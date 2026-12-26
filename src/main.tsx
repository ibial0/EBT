import { StrictMode, useEffect } from 'react'
import { useAccount } from 'wagmi'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
// Self-hosted so the app never blocks on a font CDN: display, body, data.
import '@fontsource/space-grotesk/500.css'
import '@fontsource/space-grotesk/700.css'
import '@fontsource-variable/inter-tight'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './index.css'
import { wagmiConfig } from './lib/wallet'
import { initCustomDexes } from './lib/customDex'
import { resumeTracking } from './lib/tracker'
import { reconcileUnsigned } from './lib/activity'
import { syncOrbitConfirmations } from './lib/orbitWatch'
import { resumeDepositTracking } from './lib/depositTrack'
import { resumeOrbitTracking } from './lib/orbitTrack'
import { resumeAcrossTracking } from './lib/acrossTrack'
import { getPublicClient } from 'wagmi/actions'
import { Toaster } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } },
})


/** Resume background trackers as soon as the wallet is actually known (auto-reconnect is async). */
function ResumeOnConnect() {
  const { address } = useAccount()
  useEffect(() => {
    if (!address) return
    resumeTracking()
    resumeAcrossTracking()
    resumeDepositTracking((chainId) => getPublicClient(wagmiConfig, { chainId: chainId as never }))
    resumeOrbitTracking((chainId) => getPublicClient(wagmiConfig, { chainId: chainId as never }))
  }, [address])
  return null
}

function Root() {
  useEffect(() => {
    initCustomDexes()
    // Ghost drafts (never signed) must not stay "in flight"; confirmed Orbit withdrawals must keep
    // advancing even when the user never reopens the Activity page.
    reconcileUnsigned()
    void syncOrbitConfirmations()
    const orbitTimer = window.setInterval(() => void syncOrbitConfirmations(), 30_000)
    const ghostTimer = window.setInterval(() => reconcileUnsigned(), 5 * 60_000)
      return () => {
      window.clearInterval(orbitTimer)
      window.clearInterval(ghostTimer)
    }
  }, [])
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ErrorBoundary>
            <ResumeOnConnect />
            <App />
          </ErrorBoundary>
        </BrowserRouter>
        <Toaster />
      </QueryClientProvider>
    </WagmiProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
