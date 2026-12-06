// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TestBase} from "./Vm.sol";
import {DitoEscrow} from "../src/DitoEscrow.sol";
import {IVerifier} from "../src/IVerifier.sol";
import {FactorChecker} from "../src/checkers/FactorChecker.sol";
import {TourChecker} from "../src/checkers/TourChecker.sol";
import {AttestorSetVerifier} from "../src/AttestorSetVerifier.sol";

contract Rejecter {
    receive() external payable {
        revert("no");
    }
}

contract EscrowTest is TestBase {
    DitoEscrow escrow;
    FactorChecker factor;
    TourChecker tour;
    AttestorSetVerifier attestorSet;
    address requester = address(0xA11CE);
    address solver = address(0xB0B);
    address rival = address(0xCAFE);
    bytes32 id = keccak256("bounty");

    function setUp() public {
        escrow = new DitoEscrow();
        factor = new FactorChecker();
        tour = new TourChecker();
        attestorSet = new AttestorSetVerifier();
        vm.deal(requester, 10 ether);
        vm.warp(1_000_000);
        vm.roll(100);
    }

    function fund(IVerifier verifier, bytes memory spec, DitoEscrow.Mode mode, bool commitRequired) internal {
        vm.prank(requester);
        escrow.fund{value: 1 ether}(id, verifier, keccak256(spec), uint64(block.timestamp + 1 days), 1 hours, mode, commitRequired);
    }

    function test_firstValidProofIsPaidWithoutAnyOperator() public {
        bytes memory spec = abi.encode(uint256(391));
        fund(factor, spec, DitoEscrow.Mode.First, false);
        escrow.submit(id, spec, solver, abi.encode(uint256(17), uint256(23)), bytes32(0));
        assertEq(solver.balance, 1 ether, "solver paid");
        (,,,,,,, DitoEscrow.Status status,,,,) = escrow.bounties(id);
        assertTrue(status == DitoEscrow.Status.Paid, "paid");
    }

    function test_wrongProofIsRejected() public {
        bytes memory spec = abi.encode(uint256(391));
        fund(factor, spec, DitoEscrow.Mode.First, false);
        vm.expectRevert(DitoEscrow.Rejected.selector);
        escrow.submit(id, spec, solver, abi.encode(uint256(1), uint256(391)), bytes32(0));
    }

    function test_specMustMatchTheFundedHash() public {
        fund(factor, abi.encode(uint256(391)), DitoEscrow.Mode.First, false);
        vm.expectRevert(DitoEscrow.WrongSpec.selector);
        escrow.submit(id, abi.encode(uint256(15)), solver, abi.encode(uint256(3), uint256(5)), bytes32(0));
    }

    function test_commitRevealStopsCopying() public {
        bytes memory spec = abi.encode(uint256(391));
        fund(factor, spec, DitoEscrow.Mode.First, true);
        bytes memory proof = abi.encode(uint256(17), uint256(23));
        bytes32 salt = keccak256("salt");

        // Revealing without a commitment fails.
        vm.expectRevert(DitoEscrow.NoCommitment.selector);
        escrow.submit(id, spec, solver, proof, salt);

        escrow.commit(id, escrow.commitmentOf(id, solver, keccak256(proof), salt));
        // Same block reveal is refused.
        vm.expectRevert(DitoEscrow.NoCommitment.selector);
        escrow.submit(id, spec, solver, proof, salt);

        vm.roll(block.number + 1);
        // A copier who saw the proof cannot redirect it to themselves: no matching commitment.
        vm.expectRevert(DitoEscrow.NoCommitment.selector);
        escrow.submit(id, spec, rival, proof, salt);

        escrow.submit(id, spec, solver, proof, salt);
        assertEq(solver.balance, 1 ether, "committed solver paid");
    }

    function square() internal pure returns (bytes memory) {
        int256[] memory xs = new int256[](4);
        int256[] memory ys = new int256[](4);
        (xs[0], ys[0]) = (0, 0);
        (xs[1], ys[1]) = (10, 0);
        (xs[2], ys[2]) = (10, 10);
        (xs[3], ys[3]) = (0, 10);
        return abi.encode(xs, ys, type(uint256).max);
    }

    function order(uint256 a, uint256 b, uint256 c, uint256 d) internal pure returns (bytes memory) {
        uint256[] memory o = new uint256[](4);
        (o[0], o[1], o[2], o[3]) = (a, b, c, d);
        return abi.encode(o);
    }

    function test_bestScoreWinsAfterTheRevealWindow() public {
        bytes memory spec = square();
        fund(tour, spec, DitoEscrow.Mode.Best, false);
        escrow.submit(id, spec, rival, order(0, 2, 1, 3), bytes32(0)); // crossing tour: 14 + 10 + 14 + 10
        escrow.submit(id, spec, solver, order(0, 1, 2, 3), bytes32(0)); // perimeter: 40
        vm.expectRevert(DitoEscrow.NotBetter.selector);
        escrow.submit(id, spec, rival, order(1, 2, 3, 0), bytes32(0));

        vm.expectRevert(DitoEscrow.TooEarly.selector);
        escrow.finalize(id);
        vm.warp(block.timestamp + 1 days + 1 hours);
        escrow.finalize(id);
        assertEq(solver.balance, 1 ether, "best solver paid");
        assertEq(rival.balance, 0, "rival unpaid");
    }

    function test_bestModeWithCommitsRevealsOnlyAfterDeadline() public {
        bytes memory spec = square();
        fund(tour, spec, DitoEscrow.Mode.Best, true);
        bytes memory proof = order(0, 1, 2, 3);
        escrow.commit(id, escrow.commitmentOf(id, solver, keccak256(proof), bytes32(uint256(1))));
        vm.roll(block.number + 1);
        vm.expectRevert(DitoEscrow.RevealNotOpen.selector);
        escrow.submit(id, spec, solver, proof, bytes32(uint256(1)));
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(DitoEscrow.TooLate.selector);
        escrow.commit(id, bytes32(uint256(7)));
        escrow.submit(id, spec, solver, proof, bytes32(uint256(1)));
        vm.warp(block.timestamp + 1 hours);
        escrow.finalize(id);
        assertEq(solver.balance, 1 ether, "paid after reveal");
    }

    function test_refundOnlyAfterCloseAndOnlyWithoutWinner() public {
        bytes memory spec = abi.encode(uint256(391));
        fund(factor, spec, DitoEscrow.Mode.First, false);
        vm.prank(requester);
        vm.expectRevert(DitoEscrow.TooEarly.selector);
        escrow.refund(id);
        vm.warp(block.timestamp + 1 days + 1 hours);
        vm.prank(solver);
        vm.expectRevert(DitoEscrow.NotRequester.selector);
        escrow.refund(id);
        vm.prank(requester);
        escrow.refund(id);
        assertEq(requester.balance, 10 ether, "refunded");
    }

    function test_unpayableSolverIsCreditedNotBlocking() public {
        Rejecter bad = new Rejecter();
        bytes memory spec = abi.encode(uint256(391));
        fund(factor, spec, DitoEscrow.Mode.First, false);
        escrow.submit(id, spec, address(bad), abi.encode(uint256(17), uint256(23)), bytes32(0));
        assertEq(escrow.owed(address(bad)), 1 ether, "credited");
    }

    function test_attestorThresholdPaysOnlyWithEnoughSignatures() public {
        uint256[] memory keys = new uint256[](3);
        (keys[0], keys[1], keys[2]) = (0xA1, 0xA2, 0xA3);
        address[] memory set = new address[](3);
        for (uint256 i; i < 3; ++i) set[i] = vm.addr(keys[i]);
        bytes memory spec = abi.encode(set, uint256(2), keccak256("module"), keccak256("params"));
        fund(attestorSet, spec, DitoEscrow.Mode.First, false);

        bytes32 submission = keccak256("submission");
        bytes32 digest = attestorSet.verdictDigest(id, submission, solver, 512);
        bytes[] memory one = new bytes[](1);
        one[0] = _sign(keys[0], digest);
        vm.expectRevert(DitoEscrow.Rejected.selector);
        escrow.submit(id, spec, solver, abi.encode(submission, uint256(512), one), bytes32(0));

        // Two signatures, sorted by signer address.
        (uint256 lo, uint256 hi) = set[0] < set[1] ? (keys[0], keys[1]) : (keys[1], keys[0]);
        bytes[] memory two = new bytes[](2);
        two[0] = _sign(lo, digest);
        two[1] = _sign(hi, digest);
        // A verdict for another payee does not match these signatures.
        vm.expectRevert(DitoEscrow.Rejected.selector);
        escrow.submit(id, spec, rival, abi.encode(submission, uint256(512), two), bytes32(0));
        // Duplicated signer is refused.
        bytes[] memory dup = new bytes[](2);
        dup[0] = two[0];
        dup[1] = two[0];
        vm.expectRevert(DitoEscrow.Rejected.selector);
        escrow.submit(id, spec, solver, abi.encode(submission, uint256(512), dup), bytes32(0));

        escrow.submit(id, spec, solver, abi.encode(submission, uint256(512), two), bytes32(0));
        assertEq(solver.balance, 1 ether, "paid on 2-of-3");
    }

    function test_outsiderSignatureDoesNotCount() public {
        address[] memory set = new address[](1);
        set[0] = vm.addr(0xA1);
        bytes memory spec = abi.encode(set, uint256(1), bytes32(0), bytes32(0));
        fund(attestorSet, spec, DitoEscrow.Mode.First, false);
        bytes32 digest = attestorSet.verdictDigest(id, bytes32(0), solver, 0);
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = _sign(0xBAD, digest);
        vm.expectRevert(DitoEscrow.Rejected.selector);
        escrow.submit(id, spec, solver, abi.encode(bytes32(0), uint256(0), sigs), bytes32(0));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}
