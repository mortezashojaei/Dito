// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "../IVerifier.sol";

/// @notice Colour a graph so no edge joins two nodes of the same colour. Score is the number of colours used.
/// spec  = abi.encode(uint256 nodes, uint256[] edges, uint256 maxColors)  edges are flattened (u, v) pairs
/// proof = abi.encode(bytes colors)  one byte per node
contract ColoringChecker is IVerifier {
    function verify(bytes32, bytes calldata spec, address, bytes calldata proof)
        external
        pure
        returns (bool ok, uint256 score)
    {
        (uint256 nodes, uint256[] memory edges, uint256 maxColors) = abi.decode(spec, (uint256, uint256[], uint256));
        bytes memory colors = abi.decode(proof, (bytes));
        if (colors.length != nodes || edges.length % 2 != 0) return (false, 0);

        uint256 used;
        for (uint256 i; i < nodes; ++i) {
            used |= 1 << uint8(colors[i]);
        }
        for (uint256 i; i < edges.length; i += 2) {
            uint256 u = edges[i];
            uint256 v = edges[i + 1];
            if (u >= nodes || v >= nodes) return (false, 0);
            if (colors[u] == colors[v]) return (false, 0);
        }
        uint256 count;
        while (used != 0) {
            count += used & 1;
            used >>= 1;
        }
        return (count <= maxColors, count);
    }
}
