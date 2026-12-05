// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {DitoEscrow} from "../src/DitoEscrow.sol";

interface Vm {
    function deal(address who, uint256 newBalance) external;
    function prank(address msgSender) external;
    function warp(uint256 newTimestamp) external;
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function expectRevert(bytes4 revertData) external;
    function ffi(string[] calldata commandInput) external returns (bytes memory result);
    function parseBytes(string calldata stringifiedBytes) external pure returns (bytes memory parsedBytes);
    function toString(uint256 value) external pure returns (string memory);
    function projectRoot() external view returns (string memory path);
}

contract DitoEscrowTest {
    Vm private constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    uint256 private constant VERIFIER_KEY = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    address private constant verifier = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
    address private constant requester = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
    address private constant solver = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
    address private constant rival = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;
    bytes32 private constant bountyId = 0x1111111111111111111111111111111111111111111111111111111111111111;
    bytes32 private constant submissionId = 0x2222222222222222222222222222222222222222222222222222222222222222;
    bytes32 private constant rivalSubmission = 0x3333333333333333333333333333333333333333333333333333333333333333;

    DitoEscrow private escrow;

    function setUp() public {
        escrow = new DitoEscrow();
    }

    function test_viemSignaturePaysThisDeployment() public {
        _fund(escrow, 0.02 ether);
        bytes memory digestRaw = vm.ffi(_command("digest", false));
        require(_asBytes32(digestRaw) == escrow.claimDigest(bountyId, submissionId, solver), "digest");

        bytes memory signature = vm.ffi(_command("sign", true));
        require(signature.length == 65, "signature");
        uint256 before = solver.balance;
        escrow.claim(bountyId, submissionId, solver, signature);
        require(solver.balance == before + 0.02 ether, "paid");
    }

    function test_paysTheSignedSolverOnce() public {
        _fund(escrow, 0.05 ether);
        bytes memory signature = _sign(escrow.claimDigest(bountyId, submissionId, solver));
        escrow.claim(bountyId, submissionId, solver, signature);
        require(solver.balance == 0.05 ether, "balance");
        require(address(escrow).balance == 0, "drained");

        vm.expectRevert(DitoEscrow.AlreadySettled.selector);
        escrow.claim(bountyId, submissionId, solver, signature);
    }

    function test_firstOfTwoApprovalsWins() public {
        _fund(escrow, 0.05 ether);
        bytes memory first = _sign(escrow.claimDigest(bountyId, submissionId, solver));
        bytes memory second = _sign(escrow.claimDigest(bountyId, rivalSubmission, rival));
        escrow.claim(bountyId, submissionId, solver, first);
        vm.expectRevert(DitoEscrow.AlreadySettled.selector);
        escrow.claim(bountyId, rivalSubmission, rival, second);
        require(rival.balance == 0, "rival");
    }

    function test_rejectsApprovalForAnotherSolverSubmissionOrBounty() public {
        _fund(escrow, 0.05 ether);
        bytes memory signature = _sign(escrow.claimDigest(bountyId, submissionId, solver));

        vm.expectRevert(DitoEscrow.BadSignature.selector);
        escrow.claim(bountyId, submissionId, rival, signature);
        vm.expectRevert(DitoEscrow.BadSignature.selector);
        escrow.claim(bountyId, rivalSubmission, solver, signature);

        vm.deal(requester, 1 ether);
        vm.prank(requester);
        escrow.fund{value: 0.05 ether}(rivalSubmission, verifier, uint64(block.timestamp + 1 days));
        vm.expectRevert(DitoEscrow.BadSignature.selector);
        escrow.claim(rivalSubmission, submissionId, solver, signature);
        require(solver.balance == 0, "unpaid");
    }

    function test_rejectsApprovalFromAnotherDeployment() public {
        DitoEscrow elsewhere = new DitoEscrow();
        _fund(escrow, 0.05 ether);
        _fund(elsewhere, 0.05 ether);
        bytes memory signature = _sign(escrow.claimDigest(bountyId, submissionId, solver));
        vm.expectRevert(DitoEscrow.BadSignature.selector);
        elsewhere.claim(bountyId, submissionId, solver, signature);
        require(solver.balance == 0, "unpaid");
    }

    function test_rejectsMalleatedSignature() public {
        _fund(escrow, 0.05 ether);
        bytes32 digest = escrow.claimDigest(bountyId, submissionId, solver);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(VERIFIER_KEY, digest);
        uint256 flipped = uint256(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141) - uint256(s);
        uint8 flippedV = v == 27 ? 28 : 27;
        vm.expectRevert(DitoEscrow.BadSignature.selector);
        escrow.claim(bountyId, submissionId, solver, abi.encodePacked(r, bytes32(flipped), flippedV));
    }

    function test_refundsRequesterAfterDeadlineAndNotBefore() public {
        uint64 deadline = uint64(block.timestamp + 1 days);
        vm.deal(requester, 1 ether);
        vm.prank(requester);
        escrow.fund{value: 0.1 ether}(bountyId, verifier, deadline);

        vm.warp(deadline - 1);
        vm.prank(requester);
        vm.expectRevert(DitoEscrow.TooEarly.selector);
        escrow.refund(bountyId);

        vm.warp(deadline);
        vm.prank(rival);
        vm.expectRevert(DitoEscrow.NotRequester.selector);
        escrow.refund(bountyId);

        uint256 before = requester.balance;
        vm.prank(requester);
        escrow.refund(bountyId);
        require(requester.balance == before + 0.1 ether, "refund");

        vm.prank(requester);
        vm.expectRevert(DitoEscrow.AlreadySettled.selector);
        escrow.refund(bountyId);

        bytes memory signature = _sign(escrow.claimDigest(bountyId, submissionId, solver));
        vm.expectRevert(DitoEscrow.AlreadySettled.selector);
        escrow.claim(bountyId, submissionId, solver, signature);
    }

    function test_refundAfterPaymentReverts() public {
        _fund(escrow, 0.05 ether);
        escrow.claim(bountyId, submissionId, solver, _sign(escrow.claimDigest(bountyId, submissionId, solver)));
        vm.warp(block.timestamp + 2 days);
        vm.prank(requester);
        vm.expectRevert(DitoEscrow.AlreadySettled.selector);
        escrow.refund(bountyId);
    }

    function test_secondFundingReverts() public {
        _fund(escrow, 0.05 ether);
        vm.deal(requester, 1 ether);
        vm.prank(requester);
        vm.expectRevert(DitoEscrow.AlreadyFunded.selector);
        escrow.fund{value: 0.05 ether}(bountyId, verifier, uint64(block.timestamp + 1 days));
    }

    function _fund(DitoEscrow target, uint256 amount) private {
        vm.deal(requester, 1 ether);
        vm.prank(requester);
        target.fund{value: amount}(bountyId, verifier, uint64(block.timestamp + 1 days));
    }

    function _sign(bytes32 digest) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(VERIFIER_KEY, digest);
        return abi.encodePacked(r, s, v);
    }

    function _asBytes32(bytes memory raw) private pure returns (bytes32 value) {
        require(raw.length == 32, "digest length");
        assembly {
            value := mload(add(raw, 32))
        }
    }

    function _command(string memory mode, bool withKey) private view returns (string[] memory cmd) {
        cmd = new string[](withKey ? 9 : 8);
        cmd[0] = "node";
        cmd[1] = string.concat(vm.projectRoot(), "/script/sign-claim.mjs");
        cmd[2] = mode;
        cmd[3] = vm.toString(block.chainid);
        cmd[4] = _hex(abi.encodePacked(address(escrow)));
        cmd[5] = _hex(abi.encodePacked(bountyId));
        cmd[6] = _hex(abi.encodePacked(submissionId));
        cmd[7] = _hex(abi.encodePacked(solver));
        if (withKey) cmd[8] = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    }

    function _hex(bytes memory data) private pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory out = new bytes(2 + data.length * 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 index = 0; index < data.length; index++) {
            out[2 + index * 2] = alphabet[uint8(data[index] >> 4)];
            out[3 + index * 2] = alphabet[uint8(data[index] & 0x0f)];
        }
        return string(out);
    }
}
