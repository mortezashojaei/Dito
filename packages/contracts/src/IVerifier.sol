// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Decides whether a proof solves the problem described by a bounty's spec.
/// @dev The escrow calls this with a spec whose hash the requester fixed at funding time.
/// A verifier never holds funds. `score` ranks solutions in best-score bounties: lower is better.
interface IVerifier {
    function verify(bytes32 bountyId, bytes calldata spec, address solver, bytes calldata proof)
        external
        returns (bool ok, uint256 score);
}
