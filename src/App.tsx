import React, { useEffect, useState } from "react";
import { OverlayApp } from "./components/OverlayApp";
import { SettingsApp } from "./components/SettingsApp";

declare global {
  interface Window {
    __COMPANION_ROUTE__?: "overlay" | "settings";
  }
}

function resolveRoute(): "overlay" | "settings" {
  if (typeof window !== "undefined" && window.__COMPANION_ROUTE__ === "settings") {
    return "settings";
  }
  const hash = window.location.hash.toLowerCase();
  if (hash.includes("settings")) return "settings";
  return "overlay";
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-full w-full bg-[#060B11] text-slate-100 p-6 font-sans flex flex-col justify-center gap-3">
          <div className="text-sm font-bold text-rose-400">UI Render Error</div>
          <pre className="text-xs bg-black/50 border border-white/10 rounded-lg p-3 overflow-auto text-rose-200 whitespace-pre-wrap">
            {this.state.error.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<"overlay" | "settings">(resolveRoute);

  useEffect(() => {
    const onHash = () => setRoute(resolveRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <AppErrorBoundary>
      {route === "settings" ? <SettingsApp /> : <OverlayApp />}
    </AppErrorBoundary>
  );
};

export default App;
