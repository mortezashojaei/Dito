export const baselineHookSource = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice Two storage reads: the fee cap and the extra fee live in separate slots.
contract BaselineHook {
    uint256 public maxFee;
    uint256 public extraFee;

    constructor(uint128 maxFee_, uint128 extraFee_) {
        maxFee = maxFee_;
        extraFee = extraFee_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, int256, uint24)
    {
        uint128 cap;
        uint128 extra;
        assembly {
            cap := sload(maxFee.slot)
            extra := sload(extraFee.slot)
        }
        uint128 fee = uint128(key.fee) + extra;
        if (fee > cap) fee = cap;
        return (BaselineHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
`;

export const optimizedHookSource = `// SPDX-License-Identifier: MIT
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
`;

export function storageReads(source: string): number {
  return source.match(/sload\(/g)?.length ?? 0;
}

export function verifyHook(source: string, maxReads: number): { ok: true; reads: number } | { ok: false; reason: string } {
  if (!source.includes("function beforeSwap")) return { ok: false, reason: "The hook has no beforeSwap." };
  if (!source.includes("if (fee > cap) fee = cap;")) return { ok: false, reason: "The fee cap was removed." };
  if (!source.includes("OVERRIDE_FEE_FLAG")) return { ok: false, reason: "The hook does not return a v4 fee override." };
  const reads = storageReads(source);
  if (reads < 1) return { ok: false, reason: "The hook does not read its fee config." };
  if (reads > maxReads) {
    return { ok: false, reason: `The hook uses ${reads} storage reads. The target is ${maxReads}.` };
  }
  return { ok: true, reads };
}

export const packedHookSource = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice Solidity decodes a single packed storage snapshot.
contract PackedHook {
    uint128 public maxFee;
    uint128 public extraFee;

    constructor(uint128 maxFee_, uint128 extraFee_) {
        maxFee = maxFee_;
        extraFee = extraFee_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, int256, uint24)
    {
        uint256 snapshot;
        assembly { snapshot := sload(maxFee.slot) }
        uint128 cap = uint128(snapshot);
        uint128 extra = uint128(snapshot >> 128);
        uint128 fee = uint128(key.fee) + extra;
        if (fee > cap) fee = cap;
        return (PackedHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
`;
