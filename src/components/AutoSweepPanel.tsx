import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAccount, useChainId, useSwitchChain } from 'wagmi'
import { getPublicClient, getWalletClient } from 'wagmi/actions'
import clsx from 'clsx'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  ExternalLink,
  Landmark,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
  Zap,
} from 'lucide-react'
import { AUTO_SWEEP_ALLOWANCE, autoSweepDeployment, autoSweepChains } from '../config/autoSweep'
import { getChain, type Address } from '../config/chains'
import {
  autoSweepTokens,
  buildApproveTx,
  buildConfigureTx,
  buildSetActiveTx,
  buildSweepTx,
  checkDestination,
  explorerAddressUrl,
  explorerTxUrl,
  readAutoSweepSnapshot,
  readAutoSweepSweeps,
  type AutoSweepAssetSnapshot,
} from '../lib/autoSweepCore'
import { decodeTxError } from '../lib/errors'
import { fmt, shortAddr } from '../lib/format'
import { prepareTx } from '../lib/tx'
import { ensureWalletChain, wagmiConfig } from '../lib/wallet'
import { Badge, Button, Card, ChainLogo, CopyButton, TokenIcon, notify } from './ui'
import { ConnectButton } from './Layout'

type Busy = { kind: 'setup' | 'toggle' | 'sweep' | 'asset' | 'destination'; label: string; token?: string } | null

function destinationForChain(chainId: number | undefined): number {
  const chains = autoSweepChains()
  if (chainId && chains.includes(chainId)) return chainId
  if (chains.includes(11155111)) return 11155111
  return chains[0] ?? 11155111
}

/** The Auto-Sweep card that opens the Settings page. */
export function AutoSweepPanel() {
  const { address, isConnected } = useAccount()
  const walletChainId = useChainId()
  const { switchChainAsync } = useSwitchChain()
  const queryClient = useQueryClient()
  const deployments = useMemo(() => autoSweepChains(), [])
  const [chainId, setChainId] = useState(() => destinationForChain(walletChainId))
  const pickedNetwork = useRef(false)

  useEffect(() => {
    if (pickedNetwork.current) return
    if (isConnected && deployments.includes(walletChainId) && walletChainId !== chainId) setChainId(walletChainId)
  }, [isConnected, walletChainId, deployments, chainId])

  const deployment = autoSweepDeployment(chainId)
  const chain = getChain(chainId)
  const client = useMemo(
    () => (deployment ? getPublicClient(wagmiConfig, { chainId: chainId as never }) : null),
    [deployment, chainId],
  )

  const snapshot = useQuery({
    queryKey: ['auto-sweep-snapshot', chainId, address],
    queryFn: async () => {
      if (!client || !address) throw new Error('Connect a wallet first.')
      return readAutoSweepSnapshot(client as never, chainId, address as Address)
    },
    enabled: Boolean(isConnected && address && deployment && client),
    staleTime: 3_000,
    refetchInterval: 12_000,
    retry: 0,
  })

  const config = snapshot.data?.config
  const configured = Boolean(config?.configured)
  const assets = snapshot.data?.assets ?? []
  const tokens = useMemo(() => autoSweepTokens(chainId), [chainId])

  const sweeps = useQuery({
    queryKey: ['auto-sweep-sweeps', chainId, address],
    queryFn: async () => {
      if (!client || !address) return []
      return readAutoSweepSweeps(client as never, chainId, address as Address, 4)
    },
    enabled: Boolean(isConnected && address && deployment && client && configured),
    staleTime: 5_000,
    refetchInterval: 15_000,
    retry: 0,
  })

  const [destination, setDestination] = useState('')
  const [destTouched, setDestTouched] = useState(false)
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [editingDestination, setEditingDestination] = useState(false)
  const [showAllAssets, setShowAllAssets] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)

  // Reset only the per-wallet form state when the source wallet or network changes.
  useEffect(() => {
    setDestination('')
    setDestTouched(false)
    setPicked(null)
    setEditingDestination(false)
    setShowAllAssets(false)
    setBusy(null)
  }, [address, chainId])

  const defaultPicked = useMemo(
    () =>
      new Set(
        assets
          .filter((a) => (a.balance ?? 0n) > 0n)
          .map((a) => a.token.address.toLowerCase()),
      ),
    [assets],
  )
  const chosen = picked ?? defaultPicked
  const selectedAssets = assets.filter((a) => chosen.has(a.token.address.toLowerCase()))
  const approvalsNeeded = selectedAssets.filter((a) => a.approval !== 'max')
  const destCheck = useMemo(() => checkDestination(destination, address), [destination, address])
  const showDestError = destTouched && destination.trim().length > 0 && !destCheck.ok

  const explorerContract = explorerAddressUrl(chainId, deployment?.address ?? '')
  const approvedCount = assets.filter((a) => a.approval === 'max').length
  const visibleApprovedAssets = showAllAssets
    ? assets
    : assets.filter((a) => (a.balance ?? 0n) > 0n || a.approval !== 'none')
  const visibleSetupAssets = showAllAssets
    ? assets
    : assets.filter((a) => chosen.has(a.token.address.toLowerCase()) || (a.balance ?? 0n) > 0n)
  const readyAssets = assets.filter(
    (a) => a.balance != null && a.balance > 0n && a.allowance != null && a.allowance >= a.balance,
  )

  function chooseNetwork(id: number) {
    if (id === chainId) return
    pickedNetwork.current = true
    setChainId(id)
    if (isConnected) {
      void switchChainAsync({ chainId: id }).catch(() => {
        // The page still shows the chosen network; every signature calls ensureWalletChain.
      })
    }
  }

  function toggleToken(tokenAddress: string) {
    const next = new Set(chosen)
    if (next.has(tokenAddress)) next.delete(tokenAddress)
    else next.add(tokenAddress)
    setPicked(next)
  }

  async function signAndWait(
    wallet: Awaited<ReturnType<typeof getWalletClient>>,
    prepared: Awaited<ReturnType<typeof prepareTx>>,
  ): Promise<`0x${string}`> {
    if (!wallet?.account) throw new Error('Connect a wallet first.')
    const hash = await wallet.sendTransaction({ ...prepared, account: wallet.account, chain: null })
    const receipt = await client!.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain.')
    return hash
  }

  async function walletContext() {
    if (!address || !client) throw new Error('Connect a wallet first.')
    if (!chain) throw new Error('Unknown network.')
    await ensureWalletChain(chainId)
    const wallet = await getWalletClient(wagmiConfig, { chainId: chainId as never })
    return { wallet, client, chain, account: address as Address }
  }

  async function startSetup() {
    if (busy || configured) return
    setDestTouched(true)
    if (!destCheck.ok || !destCheck.address) {
      notify(destCheck.error ?? 'Enter a valid destination wallet.', 'error')
      return
    }
    if (selectedAssets.length === 0) {
      notify('Select at least one asset to sweep.', 'error')
      return
    }
    if (!deployment) return
    setBusy({ kind: 'setup', label: approvalsNeeded.length ? 'Preparing approvals…' : 'Starting Auto-Sweep…' })
    try {
      const { wallet, client: pc, chain: cfg, account } = await walletContext()
      const pending = approvalsNeeded
      for (let i = 0; i < pending.length; i++) {
        const a = pending[i]
        setBusy({ kind: 'setup', label: `Approving ${a.token.symbol} (${i + 1} of ${pending.length})…` })
        const call = buildApproveTx(a.token.address, deployment.address, AUTO_SWEEP_ALLOWANCE)
        const prepared = await prepareTx(pc, cfg, { to: call.to, data: call.data, account })
        await signAndWait(wallet, prepared)
      }
      setBusy({ kind: 'setup', label: 'Activating Auto-Sweep…' })
      const call = buildConfigureTx(chainId, destCheck.address, true)
      const prepared = await prepareTx(pc, cfg, { to: call.to, data: call.data, account })
      await signAndWait(wallet, prepared)
      notify('Auto-Sweep is active. Approved balances will be swept to your destination.', 'success')
      setDestination('')
      setDestTouched(false)
      setPicked(null)
    } catch (e) {
      const d = decodeTxError(e, chainId)
      notify(`${d.title}: ${d.detail}`, 'error')
    } finally {
      setBusy(null)
      await queryClient.invalidateQueries({ queryKey: ['auto-sweep-snapshot', chainId, address] })
    }
  }

  async function toggleActive(next: boolean) {
    if (busy || !configured || !deployment) return
    setBusy({ kind: 'toggle', label: next ? 'Resuming Auto-Sweep…' : 'Pausing Auto-Sweep…' })
    try {
      const { wallet, client: pc, chain: cfg, account } = await walletContext()
      const call = buildSetActiveTx(chainId, next)
      const prepared = await prepareTx(pc, cfg, { to: call.to, data: call.data, account })
      await signAndWait(wallet, prepared)
      notify(
        next
          ? 'Auto-Sweep resumed. The keeper will sweep incoming approved balances.'
          : 'Auto-Sweep paused. No balances will move until you resume.',
        next ? 'success' : 'info',
      )
    } catch (e) {
      const d = decodeTxError(e, chainId)
      notify(`${d.title}: ${d.detail}`, 'error')
    } finally {
      setBusy(null)
      await queryClient.invalidateQueries({ queryKey: ['auto-sweep-snapshot', chainId, address] })
    }
  }

  async function sweepNow() {
    if (busy || !configured || !deployment || !config?.active) return
    if (readyAssets.length === 0) {
      notify('No approved balance is ready to sweep right now.', 'info')
      return
    }
    setBusy({ kind: 'sweep', label: `Sweeping ${readyAssets.length} asset${readyAssets.length === 1 ? '' : 's'}…` })
    try {
      const { wallet, client: pc, chain: cfg, account } = await walletContext()
      for (const a of readyAssets) {
        setBusy({
          kind: 'sweep',
          label: `Sweeping ${a.token.symbol} to your destination…`,
          token: a.token.address,
        })
        const call = buildSweepTx(chainId, account, a.token.address)
        const prepared = await prepareTx(pc, cfg, { to: call.to, data: call.data, account })
        await signAndWait(wallet, prepared)
      }
      notify('Sweep confirmed on-chain.', 'success')
    } catch (e) {
      const d = decodeTxError(e, chainId)
      notify(`${d.title}: ${d.detail}`, 'error')
    } finally {
      setBusy(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['auto-sweep-snapshot', chainId, address] }),
        queryClient.invalidateQueries({ queryKey: ['auto-sweep-sweeps', chainId, address] }),
      ])
    }
  }

  async function setAssetApproval(asset: AutoSweepAssetSnapshot, approve: boolean) {
    if (busy || !deployment) return
    setBusy({
      kind: 'asset',
      label: approve ? `Approving ${asset.token.symbol}…` : `Revoking ${asset.token.symbol}…`,
      token: asset.token.address,
    })
    try {
      const { wallet, client: pc, chain: cfg, account } = await walletContext()
      const call = buildApproveTx(asset.token.address, deployment.address, approve ? AUTO_SWEEP_ALLOWANCE : 0n)
      const prepared = await prepareTx(pc, cfg, { to: call.to, data: call.data, account })
      await signAndWait(wallet, prepared)
      notify(
        approve
          ? `${asset.token.symbol} approved for Auto-Sweep.`
          : `${asset.token.symbol} approval revoked. It will no longer be swept.`,
        approve ? 'success' : 'info',
      )
    } catch (e) {
      const d = decodeTxError(e, chainId)
      notify(`${d.title}: ${d.detail}`, 'error')
    } finally {
      setBusy(null)
      await queryClient.invalidateQueries({ queryKey: ['auto-sweep-snapshot', chainId, address] })
    }
  }

  async function saveDestination() {
    if (busy || !deployment || !config?.configured) return
    setDestTouched(true)
    if (!destCheck.ok || !destCheck.address) {
      notify(destCheck.error ?? 'Enter a valid destination wallet.', 'error')
      return
    }
    setBusy({ kind: 'destination', label: 'Saving destination…' })
    try {
      const { wallet, client: pc, chain: cfg, account } = await walletContext()
      const call = buildConfigureTx(chainId, destCheck.address, config.active)
      const prepared = await prepareTx(pc, cfg, { to: call.to, data: call.data, account })
      await signAndWait(wallet, prepared)
      notify('Destination updated on-chain.', 'success')
      setEditingDestination(false)
      setDestination('')
      setDestTouched(false)
    } catch (e) {
      const d = decodeTxError(e, chainId)
      notify(`${d.title}: ${d.detail}`, 'error')
    } finally {
      setBusy(null)
      await queryClient.invalidateQueries({ queryKey: ['auto-sweep-snapshot', chainId, address] })
    }
  }

  const statusBadge = !isConnected
    ? { label: 'Wallet required', tone: 'default' as const }
    : snapshot.isLoading
      ? { label: 'Reading on-chain', tone: 'default' as const }
      : snapshot.isError
        ? { label: 'Unavailable', tone: 'red' as const }
        : !configured
          ? { label: 'Not set up', tone: 'blue' as const }
          : config?.active
            ? { label: 'Active', tone: 'mint' as const }
            : { label: 'Paused', tone: 'amber' as const }

  return (
    <Card className="auto-sweep-card overflow-hidden">
      {/* header band */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line px-5 py-4.5 sm:px-6">
        <div className="flex min-w-0 items-start gap-3.5">
          <div className="relative grid size-11 shrink-0 place-items-center rounded-[12px] border border-accent/35 bg-accent/10 text-accent">
            <Zap size={20} strokeWidth={1.9} />
            {configured && config?.active ? <span className="as-live-ring" aria-hidden /> : null}
          </div>
          <div className="min-w-0">
            <div className="eyebrow flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-accent">
              Automation <span className="text-t3">·</span>{' '}
              <span className="normal-case tracking-normal text-t2">Keeper every ~5 min</span>
            </div>
            <h2 className="mt-0.5 text-[21px] leading-[27px] text-t1">Auto-Sweep</h2>
            <p className="mt-1 text-[12.5px] leading-[19px] text-t2">
              Forward approved ERC-20 balances to one fixed wallet, automatically.
            </p>
          </div>
        </div>
        <Badge tone={statusBadge.tone} className="mt-1 shrink-0">
          {statusBadge.label}
        </Badge>
      </div>

      <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.52fr)_minmax(0,1fr)] lg:gap-6">
        {/* left: control surface */}
        <div className="min-w-0 space-y-4">
          {!isConnected ? (
            <>
              <div className="panel flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-ink-800 text-t2">
                    <Wallet size={18} strokeWidth={1.8} />
                  </span>
                  <div>
                    <h3 className="text-[14px] font-semibold text-t1">Connect the source wallet</h3>
                    <p className="mt-1 max-w-[460px] text-[12px] leading-[19px] text-t2">
                      The connected wallet is the source. Approve an asset once, then the keeper can sweep its balance to
                      your fixed destination wallet.
                    </p>
                  </div>
                </div>
                <ConnectButton />
              </div>
              <div className="panel p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="col-head text-[11px]">Flow preview</div>
                  <span className="text-[10.5px] text-t3">You stay in control of the destination</span>
                </div>
                <div className="mt-4 grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-3">
                  <div className="flex items-center gap-3 rounded-[10px] border border-line bg-ink-850/70 px-3 py-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-ink-800 text-t2">
                      <Wallet size={16} strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-semibold text-t1">Source wallet</div>
                      <div className="mt-0.5 text-[10.5px] text-t3">Incoming ERC-20 balances</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-1.5 px-1 text-accent" aria-hidden>
                    <span className="h-px w-5 bg-accent/35 sm:w-7" />
                    <span className="grid size-7 place-items-center rounded-full border border-accent/40 bg-accent/10">
                      <Zap size={13} strokeWidth={2} />
                    </span>
                    <ArrowRight size={13} className="text-accent/70" />
                  </div>
                  <div className="flex items-center gap-3 rounded-[10px] border border-line bg-ink-850/70 px-3 py-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-ink-800 text-t2">
                      <Landmark size={16} strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-semibold text-t1">Fixed destination</div>
                      <div className="mt-0.5 text-[10.5px] text-t3">Set and controlled on-chain</div>
                    </div>
                  </div>
                </div>
                <p className="mt-3 text-[10.5px] leading-[17px] text-t3">
                  Tokens move only to the destination your source wallet sets. Pause on-chain or revoke an allowance at any
                  time.
                </p>
              </div>
            </>
          ) : (
            <>
              {/* network row */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="col-head text-[11px]">Network</div>
                  <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Auto-Sweep network">
                    {deployments.map((id) => {
                      const c = getChain(id)
                      if (!c) return null
                      const active = id === chainId
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => chooseNetwork(id)}
                          className={clsx(
                            'flex h-9 items-center gap-2 rounded-[9px] border px-2.5 text-[12px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98]',
                            active
                              ? 'border-accent/55 bg-accent/12 text-t1'
                              : 'border-line bg-ink-850 text-t2 hover:border-line-strong hover:bg-ink-700 hover:text-t1',
                          )}
                        >
                          <ChainLogo chain={c} size={20} />
                          {c.short}
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="text-right text-[10.5px] leading-[16px] text-t3">
                  Source wallet
                  <div className="mono mt-0.5 text-[11px] text-t1">{shortAddr(address, 6)}</div>
                </div>
              </div>

              {snapshot.isLoading ? (
                <div className="panel flex min-h-[176px] items-center justify-center gap-2.5 p-5 text-[12px] text-t2">
                  <Loader2 size={15} className="spin text-accent" />
                  Reading Auto-Sweep state on {chain?.short ?? 'this network'}…
                </div>
              ) : snapshot.isError ? (
                <div className="panel p-5">
                  <div className="flex items-start gap-2.5 text-[12.5px] text-neg">
                    <X size={15} className="mt-0.5 shrink-0" />
                    <div>
                      <div className="font-semibold">Could not read Auto-Sweep state</div>
                      <p className="mt-1 text-[11.5px] leading-[18px] text-t2">
                        {decodeTxError(snapshot.error, chainId).detail}
                      </p>
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={() => void snapshot.refetch()}>
                    <RefreshCw size={13} /> Try again
                  </Button>
                </div>
              ) : configured && config ? (
                <>
                  {/* active/paused control */}
                  <div className="panel p-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={config.active}
                          aria-label="Auto-Sweep active"
                          disabled={Boolean(busy)}
                          onClick={() => void toggleActive(!config.active)}
                          className="as-switch mt-0.5"
                        >
                          <span className="as-switch-knob" />
                        </button>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13.5px] font-semibold text-t1">
                              {config.active ? 'Auto-Sweep is active' : 'Auto-Sweep is paused'}
                            </span>
                            <span
                              className={clsx(
                                'inline-flex items-center gap-1.5 text-[10.5px] font-medium',
                                config.active ? 'text-pos' : 'text-warn',
                              )}
                            >
                              <span className={clsx('size-1.5 rounded-full', config.active ? 'bg-pos' : 'bg-warn')} />
                              {config.active ? 'Watching balances' : 'Transfers stopped'}
                            </span>
                          </div>
                          <p className="mt-1 max-w-[370px] text-[11.5px] leading-[18px] text-t2">
                            {config.active
                              ? 'The keeper checks every few minutes and sweeps approved balances on this network.'
                              : 'Paused on-chain. Balances stay in the source wallet until you resume.'}
                          </p>
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busy?.kind === 'sweep'}
                        disabled={Boolean(busy) || !config.active || readyAssets.length === 0}
                        title={
                          !config.active
                            ? 'Resume Auto-Sweep first'
                            : readyAssets.length === 0
                              ? 'No approved balance to sweep right now'
                              : 'Send a sweep transaction from your wallet now'
                        }
                        onClick={() => void sweepNow()}
                      >
                        <RefreshCw size={13} /> Sweep now
                      </Button>
                    </div>

                    {busy ? (
                      <div className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-[11.5px] text-t2" role="status">
                        <Loader2 size={13} className="spin text-accent" />
                        {busy.label}
                      </div>
                    ) : null}

                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      <div className="rounded-[9px] border border-line bg-ink-800/70 px-3 py-2.5">
                        <div className="col-head text-[10px]">Destination</div>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <span className="mono min-w-0 truncate text-[11px] text-t1" title={config.destination}>
                            {shortAddr(config.destination, 6)}
                          </span>
                          <CopyButton value={config.destination} />
                          <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-t3">
                            <Lock size={11} /> Fixed
                          </span>
                        </div>
                      </div>
                      <div className="rounded-[9px] border border-line bg-ink-800/70 px-3 py-2.5">
                        <div className="col-head text-[10px]">Approved assets</div>
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-t1">
                            {approvedCount} of {tokens.length} tokens
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] text-t3">
                            <Clock3 size={11} /> ~5 min keeper
                          </span>
                        </div>
                      </div>
                    </div>

                    {!editingDestination ? (
                      <button
                        type="button"
                        onClick={() => {
                          setDestination(config.destination)
                          setDestTouched(false)
                          setEditingDestination(true)
                        }}
                        disabled={Boolean(busy)}
                        className="mt-3 inline-flex items-center gap-1 rounded-md px-0.5 py-1 text-[11px] font-medium text-t2 transition-colors hover:text-accent disabled:opacity-50"
                      >
                        Change destination <ChevronRight size={12} />
                      </button>
                    ) : (
                      <div className="mt-3 border-t border-line pt-3">
                        <DestinationField
                          id="auto-sweep-destination-edit"
                          value={destination}
                          onChange={(v) => setDestination(v)}
                          onBlur={() => setDestTouched(true)}
                          error={showDestError ? destCheck.error : undefined}
                          hint="Only the source wallet can change this on-chain."
                        />
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            loading={busy?.kind === 'destination'}
                            disabled={Boolean(busy) || !destCheck.ok}
                            onClick={() => void saveDestination()}
                          >
                            Save destination
                          </Button>
                          <Button
                            variant="quiet"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => {
                              setEditingDestination(false)
                              setDestination('')
                              setDestTouched(false)
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* approvals */}
                  <div>
                    <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <div className="col-head text-[11px]">Assets the keeper may sweep</div>
                        <p className="mt-1 text-[11px] leading-[17px] text-t3">
                          Each token needs its own revocable approval. Revoking stops that token immediately.
                        </p>
                      </div>
                    </div>
                    {visibleApprovedAssets.length === 0 ? (
                      <div className="rounded-[9px] border border-dashed border-line px-3 py-3 text-[11px] text-t3">
                        No held or approved tokens yet. Approve an asset to let the keeper sweep it.
                      </div>
                    ) : (
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {visibleApprovedAssets.map((a) => {
                        const approved = a.approval === 'max'
                        const rowBusy = busy?.kind === 'asset' && busy.token === a.token.address
                        return (
                          <div
                            key={a.token.address}
                            className="flex min-h-[52px] items-center gap-2.5 rounded-[9px] border border-line bg-ink-850/60 px-2.5 py-2"
                          >
                            <TokenIcon
                              symbol={a.token.symbol}
                              chainId={chainId}
                              address={a.token.address}
                              size={26}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12px] font-semibold text-t1">{a.token.symbol}</span>
                                {approved ? (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-pos">
                                    <Check size={10} strokeWidth={2.4} /> Approved
                                  </span>
                                ) : a.approval === 'limited' ? (
                                  <span className="text-[10px] text-warn">Limited approval</span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 text-[10.5px] text-t3">
                                {a.balance == null ? 'Balance unavailable' : `${fmt(a.balance, a.token.decimals, 4)} ${a.token.symbol}`}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              onClick={() => void setAssetApproval(a, !approved)}
                              className={clsx(
                                'h-7 shrink-0 rounded-[7px] border px-2 text-[10.5px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:opacity-45',
                                approved
                                  ? 'border-line text-t2 hover:border-neg/40 hover:text-neg'
                                  : 'border-accent/40 bg-accent/10 text-t1 hover:bg-accent/18',
                              )}
                            >
                              {rowBusy ? (
                                <span className="inline-flex items-center gap-1">
                                  <Loader2 size={11} className="spin" />
                                </span>
                              ) : approved ? (
                                'Revoke'
                              ) : (
                                'Approve'
                              )}
                            </button>
                          </div>
                        )
                      })}
                      </div>
                    )}
                    {assets.length > visibleApprovedAssets.length || showAllAssets ? (
                      <button
                        type="button"
                        onClick={() => setShowAllAssets((v) => !v)}
                        className="mt-2 inline-flex items-center gap-1 rounded-md py-1 text-[11px] font-medium text-t2 transition-colors hover:text-accent"
                      >
                        {showAllAssets ? 'Show fewer tokens' : `Show all ${tokens.length} tokens`}
                        <ChevronDown size={12} className={clsx('transition-transform duration-200', showAllAssets && 'rotate-180')} />
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  {/* setup */}
                  <div className="panel p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[13.5px] font-semibold text-t1">Set up Auto-Sweep</h3>
                        <p className="mt-0.5 text-[11.5px] leading-[18px] text-t2">
                          One destination, a set of approvals, one activation signature.
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-t3">
                        <ShieldCheck size={12} className="text-pos" /> Non-custodial
                      </span>
                    </div>

                    <DestinationField
                      id="auto-sweep-destination"
                      value={destination}
                      onChange={(v) => {
                        setDestination(v)
                        if (destTouched) setDestTouched(true)
                      }}
                      onBlur={() => {
                        if (destination.trim()) setDestTouched(true)
                      }}
                      error={showDestError ? destCheck.error : undefined}
                      hint="This is the only wallet the keeper can send swept tokens to."
                    />

                    <div className="mt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="col-head text-[11px]">Assets to sweep</div>
                        <span className="text-[10.5px] text-t3">
                          {selectedAssets.length} selected
                          {approvalsNeeded.length > 0 ? ` · ${approvalsNeeded.length} approval${approvalsNeeded.length === 1 ? '' : 's'}` : ''}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-[17px] text-t3">
                        Tokens with a balance are selected. Pick any others you want approved for future arrivals.
                      </p>
                      {assets.length === 0 ? (
                        <div className="mt-2.5 rounded-[9px] border border-dashed border-line px-3 py-3 text-[11px] text-t3">
                          No ERC-20 tokens are listed on this network yet.
                        </div>
                      ) : (
                        <>
                      <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                        {visibleSetupAssets.length === 0 ? (
                          <div className="rounded-[9px] border border-dashed border-line px-3 py-3 text-[11px] text-t3 sm:col-span-2">
                            No token balances here yet. Show all supported tokens to approve one for future arrivals.
                          </div>
                        ) : (
                          visibleSetupAssets.map((a) => {
                            const key = a.token.address.toLowerCase()
                            const checked = chosen.has(key)
                            const balance = a.balance
                            return (
                              <button
                                type="button"
                                key={a.token.address}
                                role="checkbox"
                                aria-checked={checked}
                                title={a.token.name}
                                onClick={() => toggleToken(key)}
                                className={clsx(
                                  'flex min-h-[52px] items-center gap-2.5 rounded-[9px] border px-2.5 py-2 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.992]',
                                  checked
                                    ? 'border-accent/45 bg-accent/[0.06]'
                                    : 'border-line bg-ink-850/60 hover:border-line-strong hover:bg-ink-700/50',
                                )}
                              >
                                <span
                                  className={clsx(
                                    'grid size-[17px] shrink-0 place-items-center rounded-[5px] border transition-colors duration-150',
                                    checked
                                      ? 'border-accent bg-accent text-[#111628]'
                                      : 'border-line-strong text-transparent',
                                  )}
                                  aria-hidden
                                >
                                  <Check size={12} strokeWidth={2.6} />
                                </span>
                                <TokenIcon symbol={a.token.symbol} chainId={chainId} address={a.token.address} size={26} />
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5">
                                    <span className="text-[12px] font-semibold text-t1">{a.token.symbol}</span>
                                    {a.approval === 'max' ? (
                                      <Check size={11} className="text-pos" strokeWidth={2.4} />
                                    ) : null}
                                  </span>
                                  <span className="mt-0.5 block text-[10.5px] text-t3">
                                    {balance == null ? 'Balance unavailable' : `${fmt(balance, a.token.decimals, 4)} ${a.token.symbol}`}
                                  </span>
                                </span>
                                <span
                                  className={clsx(
                                    'shrink-0 text-[10px]',
                                    a.approval === 'max' ? 'text-pos' : a.approval === 'limited' ? 'text-warn' : 'text-t3',
                                  )}
                                >
                                  {a.approval === 'max' ? 'Approved' : a.approval === 'limited' ? 'Limited' : 'Approve'}
                                </span>
                              </button>
                            )
                          })
                        )}
                      </div>
                      {tokens.length > visibleSetupAssets.length || showAllAssets ? (
                        <button
                          type="button"
                          onClick={() => setShowAllAssets((v) => !v)}
                          className="mt-2 inline-flex items-center gap-1 rounded-md py-1 text-[11px] font-medium text-t2 transition-colors hover:text-accent"
                        >
                          {showAllAssets ? 'Show fewer tokens' : `Show all ${tokens.length} supported tokens`}
                          <ChevronDown size={12} className={clsx('transition-transform duration-200', showAllAssets && 'rotate-180')} />
                        </button>
                      ) : null}
                        </>
                      )}
                    </div>

                    {busy ? (
                      <div className="mt-4 flex items-center gap-2 border-t border-line pt-3 text-[11.5px] text-t2" role="status">
                        <Loader2 size={13} className="spin text-accent" />
                        {busy.label}
                      </div>
                    ) : null}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                      <p className="max-w-[330px] text-[10.5px] leading-[17px] text-t3">
                        {chosen.size === 0
                          ? 'Select at least one asset to sweep, then approve and start.'
                          : approvalsNeeded.length > 0
                            ? `${approvalsNeeded.length} approval${approvalsNeeded.length === 1 ? '' : 's'} + 1 activation signature. Approvals are revocable.`
                            : 'One activation signature. Approvals are already in place.'}
                      </p>
                      <Button
                        variant="primary"
                        loading={busy?.kind === 'setup'}
                        disabled={Boolean(busy) || chosen.size === 0 || !destCheck.ok}
                        onClick={() => void startSetup()}
                      >
                        {approvalsNeeded.length > 0 ? (
                          <>Approve {approvalsNeeded.length} &amp; start</>
                        ) : (
                          <>Start Auto-Sweep</>
                        )}
                        <ArrowRight size={14} />
                      </Button>
                    </div>
                  </div>
                </>
              )}

              {/* recent sweeps */}
              {configured ? (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="col-head text-[11px]">Recent sweeps</div>
                    {deployment ? (
                      <a
                        href={explorerContract}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10.5px] text-t3 transition-colors hover:text-accent"
                      >
                        Contract details <ExternalLink size={11} />
                      </a>
                    ) : null}
                  </div>
                  {sweeps.isLoading ? (
                    <div className="panel flex items-center gap-2 px-3 py-3 text-[11px] text-t2">
                      <Loader2 size={13} className="spin text-accent" /> Reading sweep history…
                    </div>
                  ) : sweeps.isError ? (
                    <div className="panel px-3 py-3 text-[11px] text-t3">
                      Sweep history is unavailable right now. The chain still enforces every sweep.
                    </div>
                  ) : (sweeps.data?.length ?? 0) === 0 ? (
                    <div className="panel flex items-center gap-2.5 px-3 py-3 text-[11px] text-t3">
                      <Clock3 size={13} /> No sweeps yet. The keeper records each transfer here.
                    </div>
                  ) : (
                    <div className="panel divide-y divide-line overflow-hidden">
                      {sweeps.data!.map((ev) => {
                        const link = explorerTxUrl(chainId, ev.txHash)
                        return (
                          <div key={ev.txHash} className="flex items-center gap-2.5 px-3 py-2.5">
                            <TokenIcon symbol={ev.tokenSymbol} chainId={chainId} address={ev.token} size={22} />
                            <span className="min-w-0 flex-1 text-[11.5px] text-t1">
                              <span className="figure font-semibold">
                                {fmt(ev.amount, ev.tokenDecimals, 6)} {ev.tokenSymbol}
                              </span>
                              <span className="ml-2 text-[10px] text-t3">· block {ev.blockNumber.toString()}</span>
                            </span>
                            {link ? (
                              <a
                                href={link}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Open sweep transaction in explorer"
                                className="rounded-md p-1 text-t3 transition-colors hover:bg-ink-700 hover:text-accent"
                              >
                                <ExternalLink size={13} />
                              </a>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* right: explanation + trust */}
        <aside className="min-w-0 space-y-3">
          <div className="panel p-4">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-t1">
              <Zap size={14} className="text-accent" /> How Auto-Sweep works
            </div>
            <ol className="mt-3 space-y-3">
              {[
                {
                  icon: Wallet,
                  title: 'Approve once',
                  text: 'Each selected token approves the Auto-Sweep contract. Approve the maximum so future arrivals are covered too.',
                },
                {
                  icon: RefreshCw,
                  title: 'Keeper sweeps',
                  text: 'Every few minutes the keeper checks active sources and calls the permissionless sweep for approved balances.',
                },
                {
                  icon: Landmark,
                  title: 'Fixed destination',
                  text: 'Tokens move from the source wallet to the destination set on-chain by that source. There is no other recipient path.',
                },
              ].map((step, i) => {
                const Icon = step.icon
                return (
                  <li key={step.title} className="flex items-start gap-3">
                    <span className="relative grid size-7 shrink-0 place-items-center rounded-[8px] border border-line bg-ink-800 text-accent">
                      <Icon size={13} strokeWidth={1.9} />
                      {i < 2 ? <span className="as-step-line" aria-hidden /> : null}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-semibold text-t1">{step.title}</div>
                      <p className="mt-0.5 text-[10.5px] leading-[17px] text-t2">{step.text}</p>
                    </div>
                  </li>
                )
              })}
            </ol>
          </div>

          <div className="rounded-[11px] border border-line bg-ink-850/60 p-4">
            <div className="flex items-center gap-2 text-[11.5px] font-semibold text-t1">
              <ShieldCheck size={14} className="text-pos" /> Trust and limits
            </div>
            <ul className="mt-2.5 space-y-2 text-[10.5px] leading-[17px] text-t2">
              {[
                'The contract has no admin and no upgrade path. Only your source wallet controls its destination and pause state.',
                'The keeper can trigger a sweep, never choose a recipient. Anyone can call sweep; funds still go to your destination.',
                'Pausing is enforced on-chain. Revoking a token allowance stops that token from being swept.',
                'ERC-20 tokens only. The native gas coin is not moved by Auto-Sweep.',
              ].map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-pos" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            {deployment ? (
              <div className="mt-3 border-t border-line pt-2.5">
                <div className="col-head text-[10px]">Contract on {chain?.short}</div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="mono min-w-0 truncate text-[10.5px] text-t2" title={deployment.address}>
                    {shortAddr(deployment.address, 5)}
                  </span>
                  <CopyButton value={deployment.address} />
                  {explorerContract ? (
                    <a
                      href={explorerContract}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-md p-1 text-t3 transition-colors hover:bg-ink-700 hover:text-accent"
                      aria-label="Open Auto-Sweep contract in explorer"
                    >
                      <ExternalLink size={11} />
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </Card>
  )
}

function DestinationField({
  id,
  value,
  onChange,
  onBlur,
  error,
  hint,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  onBlur: () => void
  error?: string
  hint: string
}) {
  return (
    <label htmlFor={id} className="block">
      <span className="col-head text-[11px]">Destination wallet</span>
      <div
        className={clsx(
          'field mt-2 flex h-[50px] items-center gap-2.5 px-3.5',
          error && 'border-neg/60 focus-within:border-neg/70 focus-within:shadow-[0_0_0_3px_rgba(255,143,143,0.10)]',
        )}
      >
        <Wallet size={15} className="shrink-0 text-t3" />
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder="0x… wallet that receives the swept tokens"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          className="input mono h-full min-w-0 flex-1 text-[12px]"
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-hint`}
        />
        {value ? (
          <button
            type="button"
            aria-label="Clear destination"
            onClick={() => onChange('')}
            className="rounded-md p-1 text-t3 transition-colors hover:bg-ink-700 hover:text-t1"
          >
            <X size={13} />
          </button>
        ) : null}
      </div>
      <p id={`${id}-hint`} className={clsx('mt-1.5 text-[10.5px] leading-[17px]', error ? 'text-neg' : 'text-t3')} role={error ? 'alert' : undefined}>
        {error ?? hint}
      </p>
    </label>
  )
}

/** Small inline hint used by Settings copy when approvals are involved. */
export const AUTO_SWEEP_SHORT_NOTE =
  'Auto-Sweep is opt-in. Swap and bridge approvals remain exact; the ongoing allowance is limited to the fixed-destination contract and can be revoked.'
