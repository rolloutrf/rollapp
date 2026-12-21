import { useEffect, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { ControlBar } from "@/components/control-bar";
import { PageActionButton } from "@/components/page-action-button";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { createScene } from "./scene/family-engine.js";
import "./reality.css";

const portraits = [
  ["pair", "Вместе"],
  ["man", "Мужчина"],
  ["woman", "Девушка"],
  ["cat", "Ребекка"],
];

export function PalaceScene({ back, localMode = false }) {
  const canvas = useRef(null);
  const engine = useRef(null);
  const [mode, setMode] = useState("pair");
  const [status, setStatus] = useState("loading");
  const [compatibility, setCompatibility] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const surface = canvas.current;

    function fail(error) {
      if (signal.aborted) return;
      controller.abort();
      engine.current = null;
      if (!compatibility && surface.dataset.backend !== "WebGL 2" && navigator.gpu) {
        setStatus("loading");
        setCompatibility(true);
      } else {
        console.warn("Не удалось открыть Дворцовую площадь", error);
        setStatus("failed");
      }
    }

    async function start() {
      if (signal.aborted) return;
      const scene = await createScene(surface, {
        signal,
        compatibility,
        onFailure: fail,
        onMode: (id) => {
          if (!signal.aborted) setMode(id);
        },
      });
      if (signal.aborted) return;
      engine.current = scene;
      scene.setMode("pair");
      setStatus("ready");
    }

    queueMicrotask(() => start().catch(fail));
    return () => {
      controller.abort();
      engine.current = null;
    };
  }, [attempt, compatibility]);

  useEffect(() => {
    function shortcut(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      const scene = engine.current;
      const view = portraits[Number(event.key) - 1];
      if (event.key === "Escape") back();
      else if (!scene) return;
      else if (view) scene.setMode(view[0]);
      else if (event.key === "+" || event.key === "=") scene.changeZoom(0.85);
      else if (event.key === "-") scene.changeZoom(1 / 0.85);
      else if (event.key === "0") scene.reset();
      else if (event.key === "ArrowLeft") scene.rotate(32, 0);
      else if (event.key === "ArrowRight") scene.rotate(-32, 0);
      else if (event.key === "ArrowUp") scene.rotate(0, 32);
      else if (event.key === "ArrowDown") scene.rotate(0, -32);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [back]);

  return (
    <main
      aria-label="Дворцовая площадь"
      className="reality-page rollapp-body dark text-foreground"
      style={{ "--card": "color-mix(in srgb, var(--background) 80%, transparent)" }}
      data-local={localMode || undefined}
      data-mode={mode}
    >
      <div className="reality-world">
        <canvas
          key={attempt + "-" + compatibility}
          ref={canvas}
          className="reality-scene"
          aria-label="Двое и кошка на Дворцовой площади"
        />
      </div>
      {status !== "ready" && (
        <div role="status" className="reality-status">
          {status === "failed" ? (
            <>
              <p>Не удалось открыть 3D-сцену.</p>
              <ControlBar>
                <PageActionButton
                  type="button"
                  onClick={() => {
                    setStatus("loading");
                    setCompatibility(false);
                    setAttempt((n) => n + 1);
                  }}
                >
                  Повторить
                </PageActionButton>
              </ControlBar>
            </>
          ) : (
            <Spinner aria-label="Загружаем Дворцовую площадь" className="size-6" />
          )}
        </div>
      )}
      <ControlBar as="header" className="reality-tools">
        <PageActionButton type="button" variant="outline" onClick={() => back()}>
          К истории
        </PageActionButton>
      </ControlBar>
      {status === "ready" && (
        <div className="reality-navigation">
          <ControlBar as="nav" className="grid grid-cols-2 items-center gap-2 sm:flex" aria-label="Ракурсы">
            {portraits.map(([id, label]) => (
              <Button
                key={id}
                type="button"
                variant={mode === id ? "default" : "outline"}
                aria-pressed={mode === id}
                onClick={() => engine.current?.setMode(id)}
              >
                {label}
              </Button>
            ))}
          </ControlBar>
          <ControlBar className="reality-zoom" aria-label="Масштаб">
            {[
              [Minus, "Отдалить", () => engine.current?.changeZoom(1 / 0.85)],
              [RotateCcw, "Вернуть камеру", () => engine.current?.reset()],
              [Plus, "Приблизить", () => engine.current?.changeZoom(0.85)],
            ].map(([Icon, label, run]) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                size="icon"
                data-control-icon
                aria-label={label}
                title={label}
                onClick={run}
              >
                <Icon aria-hidden="true" />
              </Button>
            ))}
          </ControlBar>
        </div>
      )}
    </main>
  );
}
