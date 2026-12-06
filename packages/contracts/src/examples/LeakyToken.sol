// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice A deliberately broken token for "Break it" demos. Its invariant (`supplyMatches`) says the balances add up to the
/// total supply. A transfer to yourself reads both balances before writing either, so it mints coins.
contract LeakyToken {
    mapping(address => uint256) public balanceOf;
    address[] public holders;
    mapping(address => bool) private known;
    uint256 public totalSupply;

    function faucet() external {
        _credit(msg.sender, 100);
        totalSupply += 100;
    }

    function transfer(address to, uint256 amount) external {
        uint256 fromBalance = balanceOf[msg.sender];
        uint256 toBalance = balanceOf[to];
        require(fromBalance >= amount, "balance");
        balanceOf[msg.sender] = fromBalance - amount;
        _track(to);
        balanceOf[to] = toBalance + amount;
    }

    function supplyMatches() external view returns (bool) {
        uint256 sum;
        for (uint256 i; i < holders.length; ++i) {
            sum += balanceOf[holders[i]];
        }
        return sum == totalSupply;
    }

    function _credit(address account, uint256 amount) private {
        _track(account);
        balanceOf[account] += amount;
    }

    function _track(address account) private {
        if (known[account]) return;
        known[account] = true;
        holders.push(account);
    }
}
