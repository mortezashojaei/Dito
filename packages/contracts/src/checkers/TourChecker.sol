// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "../IVerifier.sol";

/// @notice Visit every point once and return to the start. Score is the tour length.
/// @dev Each leg is floor(sqrt(dx^2 + dy^2)) so the length is an exact integer anyone can recompute.
/// spec  = abi.encode(int256[] xs, int256[] ys, uint256 maxLength)
/// proof = abi.encode(uint256[] order)
contract TourChecker is IVerifier {
    uint256 public constant MAX_POINTS = 512;
    int256 private constant MAX_COORD = 1 << 40;

    function verify(bytes32, bytes calldata spec, address, bytes calldata proof)
        external
        pure
        returns (bool ok, uint256 score)
    {
        (int256[] memory xs, int256[] memory ys, uint256 maxLength) = abi.decode(spec, (int256[], int256[], uint256));
        uint256[] memory order = abi.decode(proof, (uint256[]));
        uint256 n = xs.length;
        if (n < 2 || n > MAX_POINTS || ys.length != n || order.length != n) return (false, 0);

        uint256[] memory seen = new uint256[]((n >> 8) + 1);
        for (uint256 i; i < n; ++i) {
            uint256 city = order[i];
            if (city >= n) return (false, 0);
            uint256 bit = 1 << (city & 255);
            if (seen[city >> 8] & bit != 0) return (false, 0);
            seen[city >> 8] |= bit;
        }

        uint256 length;
        for (uint256 i; i < n; ++i) {
            uint256 a = order[i];
            uint256 b = order[(i + 1) % n];
            if (!_inRange(xs[a]) || !_inRange(ys[a])) return (false, 0);
            length += leg(xs[a], ys[a], xs[b], ys[b]);
        }
        return (length <= maxLength, length);
    }

    function leg(int256 ax, int256 ay, int256 bx, int256 by) public pure returns (uint256) {
        uint256 dx = _abs(ax - bx);
        uint256 dy = _abs(ay - by);
        return _sqrt(dx * dx + dy * dy);
    }

    function _inRange(int256 value) private pure returns (bool) {
        return value <= MAX_COORD && value >= -MAX_COORD;
    }

    function _abs(int256 value) private pure returns (uint256) {
        return value < 0 ? uint256(-value) : uint256(value);
    }

    /// @dev Floor square root (Babylonian method).
    function _sqrt(uint256 x) private pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}
