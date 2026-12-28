// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title EbtAutoSweep
 * @notice Per-source, fixed-destination ERC-20 sweeper for EBT testnets.
 *
 * Each source wallet configures exactly one destination for itself. Anyone may call
 * `sweep(source, token)`; it can only move the source's full token balance to that source's
 * configured destination. There is no admin, no upgrade path, no arbitrary call and no way for
 * a third party to redirect funds. A source can pause/resume with `setActive`, change its own
 * destination with `configure`, or stop a token permanently by revoking its ERC-20 allowance.
 *
 * Only ERC-20 assets are supported: a plain EOA cannot be made to forward its native gas coin by
 * an allowance, so native coins are intentionally out of scope.
 */
contract EbtAutoSweep {
    struct Config {
        address destination;
        bool active;
    }

    mapping(address => Config) private _configs;
    mapping(address => bool) private _known;
    address[] private _sources;
    bool private _locked;

    event Configured(address indexed source, address indexed destination, bool active);
    event ActiveChanged(address indexed source, bool active);
    event Swept(address indexed source, address indexed token, address indexed destination, uint256 amount);

    error ZeroAddress();
    error SameAddress();
    error NotConfigured();
    error Paused();
    error Reentrancy();
    error CallFailed();
    error InvalidReturn();

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    /**
     * Set (or replace) the caller's destination and active flag. A source is added to the public
     * source list the first time it configures; it cannot be removed, which is harmless because an
     * inactive or unapproved source has nothing to sweep.
     */
    function configure(address destination, bool active) external {
        if (destination == address(0)) revert ZeroAddress();
        if (destination == msg.sender || destination == address(this)) revert SameAddress();
        if (!_known[msg.sender]) {
            _known[msg.sender] = true;
            _sources.push(msg.sender);
        }
        _configs[msg.sender] = Config({ destination: destination, active: active });
        emit Configured(msg.sender, destination, active);
    }

    /** Pause or resume the caller's own auto-sweep. Paused is enforced on-chain. */
    function setActive(bool active) external {
        Config storage c = _configs[msg.sender];
        if (c.destination == address(0)) revert NotConfigured();
        c.active = active;
        emit ActiveChanged(msg.sender, active);
    }

    /**
     * Permissionless trigger: moves `source`'s full `token` balance to its configured destination.
     * Reverts for unknown/paused sources instead of silently doing nothing, so a keeper cannot
     * report a false success. A zero balance returns 0 without emitting or moving anything.
     */
    function sweep(address source, address token) external nonReentrant returns (uint256 amount) {
        Config memory c = _configs[source];
        if (c.destination == address(0)) revert NotConfigured();
        if (!c.active) revert Paused();
        if (token == address(0)) revert ZeroAddress();

        (bool balanceOk, bytes memory balanceData) = token.staticcall(abi.encodeWithSelector(0x70a08231, source));
        if (!balanceOk || balanceData.length < 32) revert CallFailed();
        amount = abi.decode(balanceData, (uint256));
        if (amount == 0) return 0;

        (bool transferOk, bytes memory transferData) = token.call(
            abi.encodeWithSelector(0x23b872dd, source, c.destination, amount)
        );
        if (!transferOk) revert CallFailed();
        if (transferData.length != 0 && (transferData.length < 32 || !abi.decode(transferData, (bool)))) {
            revert InvalidReturn();
        }

        emit Swept(source, token, c.destination, amount);
    }

    function configOf(address source) external view returns (address destination, bool active) {
        Config storage c = _configs[source];
        return (c.destination, c.active);
    }

    function sourceCount() external view returns (uint256) {
        return _sources.length;
    }

    function sourceAt(uint256 index) external view returns (address) {
        return _sources[index];
    }
}
