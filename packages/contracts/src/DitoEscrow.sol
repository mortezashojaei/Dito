// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "./IVerifier.sol";

/// @notice Holds a native-coin reward and pays whoever submits a proof that the bounty's verifier accepts.
/// @dev The escrow knows nothing about problems. A bounty fixes three things when it is funded:
/// the verifier contract, the hash of the problem spec, and the rules for winning. Anyone can then
/// call `submit` with the spec and a proof; the verifier decides. No operator key is involved.
///
/// Modes:
/// - First: the first accepted proof is paid immediately.
/// - Best: accepted proofs compete on score (lower is better) until `deadline + revealWindow`,
///   then anyone may `finalize` to pay the best one.
///
/// When `commitRequired` is set, a solver first commits to `commitmentOf(bountyId, solver, keccak256(proof), salt)`
/// and reveals in a later block, so a proof seen in the mempool cannot be copied and paid to someone else.
/// In Best mode with commits, reveals open only at the deadline, so nobody can see a rival's answer while
/// still able to commit a better one.
contract DitoEscrow {
    enum Mode {
        First,
        Best
    }

    enum Status {
        None,
        Open,
        Paid,
        Refunded
    }

    struct Bounty {
        address requester;
        uint96 amount;
        IVerifier verifier;
        uint64 deadline;
        uint32 revealWindow;
        Mode mode;
        bool commitRequired;
        Status status;
        bytes32 specHash;
        address bestSolver;
        uint256 bestScore;
        bytes32 bestProofHash;
    }

    uint32 public constant MAX_REVEAL_WINDOW = 30 days;

    mapping(bytes32 => Bounty) public bounties;
    /// @notice bountyId => commitment => block number it was recorded in.
    mapping(bytes32 => mapping(bytes32 => uint256)) public commits;
    /// @notice Rewards whose direct transfer failed, claimable with `withdraw`.
    mapping(address => uint256) public owed;

    uint256 private locked = 1;

    event Funded(
        bytes32 indexed bountyId,
        address indexed requester,
        address indexed verifier,
        bytes32 specHash,
        uint256 amount,
        uint64 deadline,
        uint32 revealWindow,
        Mode mode,
        bool commitRequired
    );
    event Committed(bytes32 indexed bountyId, bytes32 indexed commitment, address indexed sender);
    event Accepted(bytes32 indexed bountyId, address indexed solver, bytes32 proofHash, uint256 score);
    event Paid(bytes32 indexed bountyId, address indexed solver, uint256 amount, bytes32 proofHash, uint256 score);
    event Refunded(bytes32 indexed bountyId, address indexed requester, uint256 amount);

    error BadFunding();
    error AlreadyExists();
    error NotOpen();
    error TooLate();
    error TooEarly();
    error WrongSpec();
    error NoCommitment();
    error RevealNotOpen();
    error AlreadyCommitted();
    error Rejected();
    error NotBetter();
    error NoWinner();
    error HasWinner();
    error NotRequester();
    error TransferFailed();
    error Reentrant();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrant();
        locked = 2;
        _;
        locked = 1;
    }

    function fund(
        bytes32 bountyId,
        IVerifier verifier,
        bytes32 specHash,
        uint64 deadline,
        uint32 revealWindow,
        Mode mode,
        bool commitRequired
    ) external payable nonReentrant {
        if (msg.value == 0 || msg.value > type(uint96).max) revert BadFunding();
        if (address(verifier).code.length == 0 || specHash == bytes32(0)) revert BadFunding();
        if (deadline <= block.timestamp || revealWindow > MAX_REVEAL_WINDOW) revert BadFunding();
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.None) revert AlreadyExists();
        bounty.requester = msg.sender;
        bounty.amount = uint96(msg.value);
        bounty.verifier = verifier;
        bounty.deadline = deadline;
        bounty.revealWindow = revealWindow;
        bounty.mode = mode;
        bounty.commitRequired = commitRequired;
        bounty.status = Status.Open;
        bounty.specHash = specHash;
        emit Funded(bountyId, msg.sender, address(verifier), specHash, msg.value, deadline, revealWindow, mode, commitRequired);
    }

    function commit(bytes32 bountyId, bytes32 commitment) external nonReentrant {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open) revert NotOpen();
        if (block.timestamp >= bounty.deadline) revert TooLate();
        if (commits[bountyId][commitment] != 0) revert AlreadyCommitted();
        commits[bountyId][commitment] = block.number;
        emit Committed(bountyId, commitment, msg.sender);
    }

    /// @notice Submit a proof for `solver`. Anyone may relay it; the reward goes to `solver`.
    function submit(bytes32 bountyId, bytes calldata spec, address solver, bytes calldata proof, bytes32 salt)
        external
        nonReentrant
    {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open) revert NotOpen();
        if (keccak256(spec) != bounty.specHash) revert WrongSpec();
        if (block.timestamp >= closesAt(bounty)) revert TooLate();
        if (solver == address(0)) revert Rejected();
        bytes32 proofHash = keccak256(proof);

        if (bounty.commitRequired) {
            if (bounty.mode == Mode.Best && block.timestamp < bounty.deadline) revert RevealNotOpen();
            bytes32 commitment = commitmentOf(bountyId, solver, proofHash, salt);
            uint256 at = commits[bountyId][commitment];
            if (at == 0 || at >= block.number) revert NoCommitment();
            delete commits[bountyId][commitment];
        }

        (bool ok, uint256 score) = bounty.verifier.verify(bountyId, spec, solver, proof);
        if (!ok) revert Rejected();

        if (bounty.mode == Mode.First) {
            _pay(bountyId, bounty, solver, proofHash, score);
            return;
        }
        if (bounty.bestSolver != address(0) && score >= bounty.bestScore) revert NotBetter();
        bounty.bestSolver = solver;
        bounty.bestScore = score;
        bounty.bestProofHash = proofHash;
        emit Accepted(bountyId, solver, proofHash, score);
    }

    /// @notice Pays the best accepted proof once a best-score bounty closes. Anyone may call it.
    function finalize(bytes32 bountyId) external nonReentrant {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open) revert NotOpen();
        if (block.timestamp < closesAt(bounty)) revert TooEarly();
        if (bounty.bestSolver == address(0)) revert NoWinner();
        _pay(bountyId, bounty, bounty.bestSolver, bounty.bestProofHash, bounty.bestScore);
    }

    /// @notice Returns the reward to the requester once the bounty closes with no accepted proof.
    function refund(bytes32 bountyId) external nonReentrant {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open) revert NotOpen();
        if (block.timestamp < closesAt(bounty)) revert TooEarly();
        if (bounty.bestSolver != address(0)) revert HasWinner();
        if (msg.sender != bounty.requester) revert NotRequester();
        uint256 amount = bounty.amount;
        bounty.status = Status.Refunded;
        bounty.amount = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Refunded(bountyId, msg.sender, amount);
    }

    function withdraw() external nonReentrant {
        uint256 amount = owed[msg.sender];
        owed[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function commitmentOf(bytes32 bountyId, address solver, bytes32 proofHash, bytes32 salt)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(bountyId, solver, proofHash, salt));
    }

    function closesAt(bytes32 bountyId) external view returns (uint256) {
        return closesAt(bounties[bountyId]);
    }

    function closesAt(Bounty storage bounty) private view returns (uint256) {
        return uint256(bounty.deadline) + bounty.revealWindow;
    }

    function _pay(bytes32 bountyId, Bounty storage bounty, address solver, bytes32 proofHash, uint256 score) private {
        uint256 amount = bounty.amount;
        bounty.status = Status.Paid;
        bounty.amount = 0;
        bounty.bestSolver = solver;
        bounty.bestScore = score;
        bounty.bestProofHash = proofHash;
        // A solver that cannot receive coins must not block settlement: credit it instead.
        (bool ok,) = solver.call{value: amount}("");
        if (!ok) owed[solver] += amount;
        emit Paid(bountyId, solver, amount, proofHash, score);
    }
}
