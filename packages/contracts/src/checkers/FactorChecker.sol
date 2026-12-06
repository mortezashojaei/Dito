// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "../IVerifier.sol";

/// @notice Find two non-trivial factors of n.
/// spec  = abi.encode(uint256 n)
/// proof = abi.encode(uint256 p, uint256 q)
contract FactorChecker is IVerifier {
    function verify(bytes32, bytes calldata spec, address, bytes calldata proof)
        external
        pure
        returns (bool ok, uint256 score)
    {
        uint256 n = abi.decode(spec, (uint256));
        (uint256 p, uint256 q) = abi.decode(proof, (uint256, uint256));
        if (p < 2 || q < 2) return (false, 0);
        if (p > type(uint256).max / q) return (false, 0);
        return (p * q == n, 0);
    }
}
