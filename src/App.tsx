import { useMemo } from "react";
import { HostView } from "./components/HostView";
import { SetupView } from "./components/SetupView";
import { Toast } from "./components/Toast";
import { ViewerView } from "./components/ViewerView";
import { useToast } from "./hooks/useToast";
import { parseAppRoute } from "./utils/shareSession";

export default function App() {
  const { toastMessage, showToast } = useToast();

  const route = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return parseAppRoute(search);
  }, []);

  return (
    <>
      {route.mode === "viewer" && (
        <ViewerView
          roomId={route.roomId}
          directPeer={Boolean(route.direct)}
          onToast={showToast}
        />
      )}
      {route.mode === "host" && (
        <HostView
          roomId={route.roomId}
          customVideoUrl={route.customVideoUrl}
          onToast={showToast}
        />
      )}
      {route.mode === "setup" && <SetupView onToast={showToast} />}
      <Toast message={toastMessage} />
    </>
  );
}
