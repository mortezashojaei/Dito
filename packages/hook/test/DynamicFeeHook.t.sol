// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaselineHook} from "../src/BaselineHook.sol";
import {PackedHook} from "../src/PackedHook.sol";
import {OptimizedHook} from "../src/OptimizedHook.sol";
import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "../src/Types.sol";

interface Vm {
    function assume(bool condition) external;
}

contract DynamicFeeHookTest {
    bool public IS_TEST = true;
    Vm private constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

    event GasMeasured(string kind, uint256 used);

    function testFuzz_hooksChargeTheSameCappedFee(uint24 poolFee, uint24 extra, uint24 cap) public {
        vm.assume(poolFee < OVERRIDE_FEE_FLAG);
        vm.assume(extra < OVERRIDE_FEE_FLAG);
        vm.assume(cap < OVERRIDE_FEE_FLAG);

        BaselineHook baseline = new BaselineHook(cap, extra);
        OptimizedHook optimized = new OptimizedHook(cap, extra);
        PackedHook packed = new PackedHook(cap, extra);
        PoolKey memory key = PoolKey(address(1), address(2), poolFee, 60, address(0));
        SwapParams memory params = SwapParams(true, -1, 0);

        (, , uint24 baselineFee) = baseline.beforeSwap(address(this), key, params, "");
        (, , uint24 optimizedFee) = optimized.beforeSwap(address(this), key, params, "");

        uint256 raw = uint256(poolFee) + uint256(extra);
        uint256 capped = raw > cap ? cap : raw;
        uint24 expected = uint24(capped) | OVERRIDE_FEE_FLAG;
        require(baselineFee == expected, "baseline fee");
        require(optimizedFee == expected, "optimized fee");
        (, , uint24 packedFee) = packed.beforeSwap(address(this), key, params, "");
        require(packedFee == expected, "packed fee");
    }

    function test_optimizedBeforeSwapUsesLessGas() public {
        BaselineHook baseline = new BaselineHook(3000, 100);
        OptimizedHook optimized = new OptimizedHook(3000, 100);
        PoolKey memory key = PoolKey(address(1), address(2), 500, 60, address(0));
        SwapParams memory params = SwapParams(true, -100, 0);

        // Warm both accounts and their storage explicitly. Constructor access
        // warmth differs between Foundry versions and must not bias this comparison.
        baseline.beforeSwap(address(this), key, params, "");
        optimized.beforeSwap(address(this), key, params, "");

        uint256 baselineStart = gasleft();
        baseline.beforeSwap(address(this), key, params, "");
        uint256 baselineGas = baselineStart - gasleft();

        uint256 optimizedStart = gasleft();
        optimized.beforeSwap(address(this), key, params, "");
        uint256 optimizedGas = optimizedStart - gasleft();

        emit GasMeasured("baseline", baselineGas);
        emit GasMeasured("optimized", optimizedGas);
        // Compare equivalent warm calls, including their ABI encoding overhead.
        require(optimizedGas < baselineGas, "optimized hook did not use less gas");
    }
}
