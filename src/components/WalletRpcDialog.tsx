import { AlertTriangle, Check, Copy } from 'lucide-react'
import { Button, Modal, notify } from './ui'
import { copy } from '../lib/format'
import { clearWalletRpcFailure, useWalletRpcFailure, type WalletRpcFailure } from '../lib/walletHealth'

function stepsFor(f: WalletRpcFailure): string[] {
  if (f.walletKey === 'rabby') {
    return [
      `Open Rabby → Settings → Modify RPC URL (or Add Custom Network if ${f.chainName} is not listed).`,
      `Select ${f.chainName} and replace its RPC URL with the working URL above.`,
      'Save, return to this tab, then press Bridge again.',
    ]
  }
  if (f.walletKey === 'metamask') {
    return [
      `Open MetaMask → Settings → Networks → ${f.chainName}.`,
      'Open Edit, replace the RPC URL with the working URL above, and save.',
      'Return to this tab and press Bridge again.',
    ]
  }
  if (f.walletKey === 'okx') {
    return [
      `Open OKX Wallet → Settings → Networks → ${f.chainName}.`,
      'Edit the network and replace its RPC URL with the working URL above.',
      'Save, return to this tab, then press Bridge again.',
    ]
  }
  return [
    `Open your wallet's network settings and select ${f.chainName}.`,
    'Replace its RPC URL with the working URL above (or add the network again if it is missing).',
    'Save, return to this tab, then press Bridge again.',
  ]
}

function Row({ label, value }: { label: string; value?: string }) {
  if (!value) return null
  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <span className="text-t3">{label}</span>
      <span className="mono text-right text-[12px] text-t2">{value}</span>
    </div>
  )
}

/** Global dialog: shows whenever ensureWalletChain finds the wallet's own RPC unreachable. */
export function WalletRpcDialog() {
  const failure = useWalletRpcFailure()
  if (!failure) return null
  const close = () => clearWalletRpcFailure()
  const copyRpc = () => {
    copy(failure.rpcUrl)
    notify('RPC URL copied', 'success')
  }
  return (
    <Modal open onClose={close} title="Fix your wallet's RPC" width="max-w-lg">
      <div className="space-y-4 p-5 text-[13px] leading-5 text-t2">
        <div className="rounded-[10px] border border-neg/35 bg-neg/10 px-4 py-3.5">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-neg" />
            <div>
              <div className="font-medium text-t1">
                {failure.walletName} can't reach {failure.chainName}
              </div>
              <p className="mt-1 text-t2">
                This site can reach {failure.chainName}, so the route and the transaction are fine.
                The RPC address saved inside {failure.walletName} is not answering. That is why the
                approval showed <span className="text-t1">Unknown</span>,{' '}
                <span className="text-t1">Network fee —</span> or{' '}
                <span className="text-t1">Failed to fetch</span> and Confirm stayed disabled.
              </p>
            </div>
          </div>
        </div>

        <div>
          <div className="label mb-2">Working RPC URL</div>
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line-strong bg-ink-900 px-3.5 py-3">
            <code className="mono min-w-0 break-all text-[12px] text-t1">{failure.rpcUrl}</code>
            <button
              onClick={copyRpc}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 py-1.5 text-[12px] text-t1 transition-colors hover:bg-ink-700"
            >
              <Copy size={13} /> Copy
            </button>
          </div>
          {failure.fallbackRpc && (
            <div className="mt-2 text-[12px] text-t3">
              Backup RPC: <span className="mono text-t2">{failure.fallbackRpc}</span>
            </div>
          )}
        </div>

        <div>
          <div className="label mb-2">How to fix it in {failure.walletName}</div>
          <ol className="space-y-2">
            {stepsFor(failure).map((step, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-[11px] text-t2">
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="rounded-[10px] border border-line bg-ink-900/50 px-4 py-2.5">
          <div className="label mb-1.5">Network details, if you need to add it again</div>
          <Row label="Network" value={failure.chainName} />
          <Row label="Chain ID" value={String(failure.chainId)} />
          <Row label="Currency symbol" value={failure.chainSymbol} />
          <Row label="Explorer" value={failure.explorerUrl} />
        </div>

        <p className="text-[12px] leading-5 text-t3">
          Your funds are safe. A website cannot edit your wallet's network settings, so this one RPC
          URL has to be pasted inside {failure.walletName}. After changing it, retry the bridge;
          the approval should show USDC and a network fee normally.
        </p>

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="inline-flex items-center gap-1.5 text-[12px] text-t3">
            <Check size={13} className="text-pos" /> Funds stay in your wallet; only the RPC setting changes.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="quiet" onClick={close}>
              Close
            </Button>
            <Button variant="primary" onClick={copyRpc}>
              <Copy size={14} /> Copy RPC URL
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
