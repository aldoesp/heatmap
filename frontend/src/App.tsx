import { lazy, Suspense, useLayoutEffect } from "react"
import Particles from "./components/ui/Particles"
import { Navbar } from "./components/layout/Navbar"
import { UploadPage } from "./components/upload/UploadPage"
import { useHashRoute } from "./hooks/useHashRoutes"
import { startApiSync } from "./lib/apiSync"
import { useTheme } from "./lib/theme"

const ScanPage = lazy(() =>
  import("./components/scan/ScanPage").then(({ ScanPage }) => ({ default: ScanPage }))
)
const SurveysPage = lazy(() =>
  import("./components/surveys/SurveysPage").then(({ SurveysPage }) => ({ default: SurveysPage }))
)
const SurveysLibraryPage = lazy(() =>
  import("./components/surveys/SurveysLibraryPage").then(({ SurveysLibraryPage }) => ({ default: SurveysLibraryPage }))
)
const HeatmapPage = lazy(() =>
  import("./components/heatmap/HeatmapPage").then(({ HeatmapPage }) => ({ default: HeatmapPage }))
)
const SettingsPage = lazy(() =>
  import("./components/settings/SettingsPage").then(({ SettingsPage }) => ({ default: SettingsPage }))
)
const ChannelAnalyzerPage = lazy(() =>
  import("./components/channels/ChannelAnalyzerPage").then(({ ChannelAnalyzerPage }) => ({ default: ChannelAnalyzerPage }))
)
import { authRequest, type User } from './lib/auth'
function App({ user }: {user: User}) {
  async function logout() {
    try {
      await authRequest('logout', {})
      window.dispatchEvent(new Event('heatmap-session-expired'))
      try { localStorage.setItem('heatmap:session-change', String(Date.now())) } catch { /* optional */ }
    } catch { window.dispatchEvent(new Event('heatmap-logout-error')) }
  }
  const route = useHashRoute()
  const { theme } = useTheme()
  useLayoutEffect(startApiSync, [])

  return (
    <main className="relative min-h-screen overflow-x-clip bg-bg">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
        <Particles
          key={theme}
          particleColors={theme === "dark" ? ["#ffffff"] : ["#b6aea1"]}
          particleCount={theme === "dark" ? 200 : 120}
          particleSpread={10}
          speed={0.1}
          particleBaseSize={100}
          moveParticlesOnHover
          alphaParticles={false}
          disableRotation={false}
          pixelRatio={1}
        />
      </div>
      <div className="relative z-10">
      <Navbar />
      <Suspense fallback={<div role="status" className="mx-auto max-w-[1320px] px-4 py-12 text-sm text-text-dim">Chargement de l’écran…</div>}>
        {route === 'scan' && <ScanPage />}
        {route === 'surveys' && <SurveysLibraryPage />}
        {route === 'releves' && <SurveysPage />}
        {route === 'heatmap' && <HeatmapPage />}
        {route === 'channels' && <ChannelAnalyzerPage />}
        {route === 'settings' && <SettingsPage />}
        {route === 'account' && <section className="page-shell"><p className="label mb-2">Espace personnel</p><h1 className="page-title">Mon compte</h1><div className="surface mt-5 max-w-xl p-5"><dl className="grid gap-4"><div><dt className="label mb-1">Nom</dt><dd>{user.name}</dd></div><div><dt className="label mb-1">Adresse e-mail</dt><dd>{user.email}</dd></div></dl><button className="btn-secondary mt-5" type="button" onClick={() => void logout()}>Se déconnecter</button></div></section>}
      </Suspense>
      {route === 'upload' && <UploadPage />}
      </div>
    </main>
  )
}

export default App
