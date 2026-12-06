// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "../IVerifier.sol";

/// @notice Satisfy a CNF formula, or as many clauses as the bounty asks (Max-SAT). Score is the number of
/// unsatisfied clauses.
/// spec  = abi.encode(uint256 numVars, int256[] literals, uint256 maxUnsatisfied)
///         `literals` is DIMACS-style: clauses of signed variable numbers, each ended by 0.
/// proof = abi.encode(bytes assignment), bit (v - 1) is the value of variable v (LSB first within each byte).
contract SatChecker is IVerifier {
    function verify(bytes32, bytes calldata spec, address, bytes calldata proof)
        external
        pure
        returns (bool ok, uint256 score)
    {
        (uint256 numVars, int256[] memory literals, uint256 maxUnsatisfied) =
            abi.decode(spec, (uint256, int256[], uint256));
        bytes memory assignment = abi.decode(proof, (bytes));
        if (assignment.length * 8 < numVars) return (false, 0);

        uint256 unsatisfied;
        bool satisfied;
        bool open;
        for (uint256 i; i < literals.length; ++i) {
            int256 literal = literals[i];
            if (literal == 0) {
                if (open && !satisfied) ++unsatisfied;
                satisfied = false;
                open = false;
                continue;
            }
            open = true;
            uint256 variable = literal < 0 ? uint256(-literal) : uint256(literal);
            if (variable == 0 || variable > numVars) return (false, 0);
            bool value = (uint8(assignment[(variable - 1) >> 3]) >> ((variable - 1) & 7)) & 1 == 1;
            if (value == (literal > 0)) satisfied = true;
        }
        if (open && !satisfied) ++unsatisfied;
        return (unsatisfied <= maxUnsatisfied, unsatisfied);
    }
}
