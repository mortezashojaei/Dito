// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice One storage read for the fee cap and the extra fee.
contract OptimizedHook {
    /// @dev High 128 bits are the cap. Low 128 bits are the extra fee.
    uint256 public packedFees;

    constructor(uint128 maxFee, uint128 extraFee) {
        packedFees = (uint256(maxFee) << 128) | extraFee;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, int256, uint24)
    {
        uint128 cap;
        uint128 extra;
        assembly {
            let packed := sload(packedFees.slot)
            cap := shr(128, packed)
            extra := and(packed, 0xffffffffffffffffffffffffffffffff)
        }
        uint128 fee = uint128(key.fee) + extra;
        if (fee > cap) fee = cap;
        return (OptimizedHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
