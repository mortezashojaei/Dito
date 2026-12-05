// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Holds a native-coin reward and pays the first solver whose approval the designated verifier signed.
/// @dev The signature is EIP-712 bound to this contract and chain, so an approval cannot be replayed elsewhere.
contract DitoEscrow {
    struct Bounty {
        address requester;
        address verifier;
        uint96 amount;
        uint64 deadline;
        bool funded;
        bool settled;
    }

    mapping(bytes32 => Bounty) public bounties;

    event Funded(bytes32 indexed bountyId, address indexed requester, uint256 amount, uint64 deadline, address verifier);
    event Paid(bytes32 indexed bountyId, bytes32 indexed submissionId, address indexed solver, uint256 amount);
    event Refunded(bytes32 indexed bountyId, address indexed requester, uint256 amount);

    error NothingToFund();
    error DeadlinePassed();
    error AlreadyFunded();
    error NotFunded();
    error AlreadySettled();
    error BadSignature();
    error TooEarly();
    error NotRequester();
    error TransferFailed();

    bytes32 private constant CLAIM_TYPEHASH = keccak256("Claim(bytes32 bountyId,bytes32 submissionId,address solver)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant NAME_HASH = keccak256("DitoEscrow");
    bytes32 private constant VERSION_HASH = keccak256("1");
    uint256 private constant SECP256K1N_HALF = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function fund(bytes32 bountyId, address verifier, uint64 deadline) external payable {
        if (msg.value == 0 || msg.value > type(uint96).max || verifier == address(0)) revert NothingToFund();
        if (deadline <= block.timestamp) revert DeadlinePassed();
        Bounty storage bounty = bounties[bountyId];
        if (bounty.funded) revert AlreadyFunded();
        bounty.requester = msg.sender;
        bounty.verifier = verifier;
        bounty.amount = uint96(msg.value);
        bounty.deadline = deadline;
        bounty.funded = true;
        emit Funded(bountyId, msg.sender, msg.value, deadline, verifier);
    }

    function claim(bytes32 bountyId, bytes32 submissionId, address solver, bytes calldata signature) external {
        Bounty storage bounty = bounties[bountyId];
        if (!bounty.funded) revert NotFunded();
        if (bounty.settled) revert AlreadySettled();
        if (solver == address(0) || !_valid(bounty.verifier, bountyId, submissionId, solver, signature)) revert BadSignature();
        uint256 amount = bounty.amount;
        bounty.settled = true;
        bounty.amount = 0;
        (bool ok,) = solver.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Paid(bountyId, submissionId, solver, amount);
    }

    function refund(bytes32 bountyId) external {
        Bounty storage bounty = bounties[bountyId];
        if (!bounty.funded) revert NotFunded();
        if (bounty.settled) revert AlreadySettled();
        if (block.timestamp < bounty.deadline) revert TooEarly();
        if (msg.sender != bounty.requester) revert NotRequester();
        uint256 amount = bounty.amount;
        bounty.settled = true;
        bounty.amount = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Refunded(bountyId, msg.sender, amount);
    }

    function claimDigest(bytes32 bountyId, bytes32 submissionId, address solver) external view returns (bytes32) {
        return _digest(bountyId, submissionId, solver);
    }

    /// @dev Rejects high-s signatures so one approval cannot be rewritten into a second valid encoding.
    function _valid(
        address verifier,
        bytes32 bountyId,
        bytes32 submissionId,
        address solver,
        bytes calldata signature
    ) private view returns (bool) {
        if (signature.length != 65) return false;
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (uint256(s) > SECP256K1N_HALF) return false;
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return false;
        return ecrecover(_digest(bountyId, submissionId, solver), v, r, s) == verifier;
    }

    function _digest(bytes32 bountyId, bytes32 submissionId, address solver) private view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(CLAIM_TYPEHASH, bountyId, submissionId, solver));
        bytes32 domain = keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }
}
