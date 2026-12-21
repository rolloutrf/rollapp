import { story } from "./story.js";
import { PalaceScene } from "./palace-page.jsx";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Info,
  Maximize,
  Minimize,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  UsersRound,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ControlBar } from "@/components/control-bar";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { SPHERE_APPLICATIONS } from "../../../shared/modules/shell/applications.js";
import { Avatar } from "@/modules/profile/profile-avatar";
import { useRealityPeople } from "./use-reality-people.js";
import { PeopleDialog } from "./people-dialog.jsx";
import { friendsPerView, sceneCast } from "./participants.js";
import poster from "./assets/reference.webp";
import { createScene } from "./scene/engine.js";
import { soundscape } from "./scene/sound.js";
import "./reality.css";

const guestModes = {
  all: "Обзор",
  source: "Источник",
  spirit: "Дух",
  orbs: "Монады",
  soul: "Душа",
  lake: "Мир",
  woman: "Её глазами",
  man: "Его глазами",
  pine: "Медные кольца",
  high: "С высоты",
  shore: "У колонны",
  reflection: "Главный штаб",
  leftPortrait: "Слева",
  rightPortrait: "Справа",
  near: "К Дворцовой",
  heroes: "Герои",
};
function cameraLabels(viewer, friend) {
  if (!viewer) return guestModes;
  const { all, ...rest } = guestModes;
  if (!friend) {
    delete rest.man;
    delete rest.rightPortrait;
  }
  return {
    all,
    ...(friend && { together: "Вместе" }),
    ...rest,
    woman: "Моими глазами",
    ...(friend && { man: "Глазами друга" }),
  };
}
const shortcuts = ["all", "source", "orbs", "lake", "woman", "man", "spirit", "soul"];
const guestMeaning = {
  spirit: "Золотые нити связывают каждого человека с общим источником.",
  soul: "Она замечает золотую искру над пальцами. Весь мир на миг сужается до этой точки света.",
  soulMan: "Он поднимает руку и видит линии на своей ладони.",
};

function Tool({ icon: Icon, label, ...props }) {
  return (
    <Button type="button" variant="outline" size="icon" data-control-icon aria-label={label} title={label} {...props}>
      <Icon aria-hidden="true" />
    </Button>
  );
}

function Guide({ backend, open, onOpenChange, personal }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="rollapp-body grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl">
        <ControlBar className="flex items-center justify-between gap-2">
          <DialogTitle>Природа реальности</DialogTitle>
          <DialogClose render={<Button variant="outline" size="icon" data-control-icon aria-label="Закрыть" />}>
            <X aria-hidden="true" />
          </DialogClose>
        </ControlBar>
        <article className="typeset typeset-rollapp typeset-document min-h-0 overflow-y-auto">
          <img src={poster} alt="Монады над Дворцовой площадью" className="mx-auto max-h-44 rounded-xl" />
          <p>В каждой сфере, или монаде, виден один и тот же мир с иной точки зрения.</p>
          {personal && (
            <p>
              Ваша фигура слева. Откройте «Люди в сцене», чтобы выбрать свой образ или посмотреть на площадь вместе с
              друзьями. В сцене видны только ваши взаимные подписки. Выберите имя над фигурой, чтобы сменить ракурс.
            </p>
          )}
          <p>
            В этой философской модели золотая нить символизирует дух, связь с общим источником. Голубая сфера обозначает
            душу и её личный опыт. Голубая нить связывает её с телом.
          </p>
          <h3>Управление</h3>
          <p>
            Нажмите на человека, сферу или медные кольца, чтобы сменить ракурс. Коснитесь брусчатки, чтобы послать
            световой импульс. Перетаскивайте сцену для поворота и меняйте масштаб двумя пальцами или колёсиком мыши.
          </p>
          <p>
            Клавиши 1–8 переключают ракурсы. Стрелки поворачивают камеру, + и − меняют масштаб. Пробел ставит сцену на
            паузу, H скрывает управление, Esc возвращает обзор.
          </p>
          <p className="text-muted-foreground">
            Three.js · {backend} ·{" "}
            <a href="/reality-credits.txt" target="_blank" rel="noreferrer">
              Материалы и лицензии
            </a>
          </p>
        </article>
      </DialogContent>
    </Dialog>
  );
}

function ViewControls({ mode, choose, modes }) {
  const views = Object.keys(modes);
  const mainViews = views.slice(0, views.indexOf("woman") + 1);
  const selected = mode === "soulMan" ? "soul" : mode;
  const current = views.indexOf(selected);
  const detail = current >= views.indexOf("woman");
  const step = (delta) => choose(views[(current + delta + views.length) % views.length]);
  return (
    <ControlBar as="nav" className="reality-views" aria-label="Ракурсы">
      <div className="reality-modes">
        {mainViews.map((id) => {
          const active = id === "woman" ? detail : id === selected;
          return (
            <Button
              key={id}
              type="button"
              variant={active ? "default" : "outline"}
              aria-pressed={active}
              onClick={() => choose(id)}
            >
              {id === "woman" ? "Взгляд" : modes[id]}
            </Button>
          );
        })}
      </div>
      <div className="reality-picker" data-detail={detail || undefined}>
        <Tool label="Предыдущий ракурс" icon={ChevronLeft} onClick={() => step(-1)} />
        <Select value={selected} onValueChange={(id) => id && choose(id)}>
          <SelectTrigger className="space-select" aria-label="Выбрать ракурс">
            <SelectValue>{(value) => <span className="space-select__label">{modes[value]}</span>}</SelectValue>
          </SelectTrigger>
          <SelectContent side="top" alignItemWithTrigger={false}>
            {views.map((id) => (
              <SelectItem key={id} value={id}>
                {modes[id]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tool label="Следующий ракурс" icon={ChevronRight} onClick={() => step(1)} />
      </div>
    </ControlBar>
  );
}

export default function RealityPage() {
  const { viewer, friends, loading, error, retry } = useRealityPeople();
  const location = useLocation();
  const navigate = useNavigate();
  function back() {
    if (location.state?.realityFromApp && history.state?.idx > 0) return navigate(-1);
    if (
      history.length > 1 &&
      Object.values(SPHERE_APPLICATIONS).some(({ host }) => document.referrer.startsWith("https://" + host + "/"))
    )
      return window.history.back();
    navigate("/", { replace: true });
  }
  if (loading || error)
    return (
      <main className="reality-page rollapp-body">
        <div className="reality-status" role="status">
          {error ? (
            <>
              <p>{error}</p>
              <ControlBar>
                <Button onClick={retry}>Повторить</Button>
              </ControlBar>
            </>
          ) : (
            <>
              <Spinner aria-hidden="true" />
              Загружаем сцену…
            </>
          )}
        </div>
        <ControlBar as="header" className="reality-tools">
          <Tool icon={ArrowLeft} label="Назад в РОЛЛАПП" onClick={back} />
        </ControlBar>
      </main>
    );
  // A changed account or membership must remove old meshes, labels and cameras.
  const roster = JSON.stringify([viewer?.id, ...friends.map((friend) => friend.id)]);
  return <RealityScene key={roster} viewer={viewer} friends={friends} back={back} />;
}

export function RealityScene({ viewer, friends = [], back, localMode = false }) {
  const [portraits, setPortraits] = useState(false);
  return portraits ? (
    <PalaceScene back={() => setPortraits(false)} localMode={localMode} />
  ) : (
    <SquareStory viewer={viewer} friends={friends} back={back} openPortraits={() => setPortraits(true)} />
  );
}
function SquareStory({ viewer, friends, back, openPortraits }) {
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(friends[0]?.id);
  // A display preference on this device. Never store names, photos or friend lists.
  const styleKey = viewer && `rollapp:reality:style:${viewer.id}`;
  const [appearance, setAppearance] = useState(() => {
    try {
      const style = styleKey && localStorage.getItem(styleKey);
      if (style === "male" || style === "female") return style;
    } catch {
      /* Continue without storage if the browser disables it. */
    }
    return "auto";
  });
  const [markers, setMarkers] = useState([]);
  const { members, page, pages } = sceneCast(viewer, friends, selectedId, appearance);
  const friend = members[1];
  const modes = cameraLabels(viewer, friend);
  const meaning = viewer
    ? {
        spirit: guestMeaning.spirit,
        soul: "Вы замечаете свет на мостовой. Это мгновение становится частью вашей памяти.",
        soulMan: "Ваш друг видит линии на своей ладони.",
      }
    : guestMeaning;
  const latest = useRef(null);
  const engine = useRef(null);
  const audio = useRef(null);
  const canvas = useRef(null);
  const tip = useRef(null);
  const [mode, setMode] = useState("all");
  const [paused, setPaused] = useState(false);
  const [audible, setAudible] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [guide, setGuide] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [full, setFull] = useState(false);
  const [backend, setBackend] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [compatibility, setCompatibility] = useState(false);
  const [chapter, setChapter] = useState(-1);
  const chapters = viewer
    ? [
        ...story.slice(0, 5),
        ["woman", "Внимание", "Взгляните на площадь своими глазами. Какую деталь вы заметили первой?"],
        ...(friend
          ? [["man", "Другой взгляд", "Вы на месте друга. Перед вами та же площадь, но что изменилось в поле зрения?"]]
          : []),
        ["all", "Память", "Закройте на миг глаза. Какие детали площади вы помните?"],
      ]
    : story;
  const part = chapters[chapter];
  function tell(i) {
    const next = chapters[i];
    setChapter(next ? i : -1);
    engine.current?.setMode(next?.[0] ?? "all");
  }
  useEffect(() => {
    if (!part || paused || guide || peopleOpen || hidden) return;
    let ticks = 32;
    const timer = setInterval(() => {
      if (!document.hidden && --ticks === 0) tell(chapter + 1);
    }, 250);
    return () => clearInterval(timer);
  }, [chapter, paused, guide, peopleOpen, hidden, viewer, friend]);
  useEffect(() => {
    if (part && mode !== part[0]) setChapter(-1);
  }, [mode, part]);
  const choose = (id) => (id === "heroes" ? openPortraits() : engine.current?.setMode(id));
  const pause = () => {
    if (engine.current) setPaused(engine.current.pause());
  };
  const hide = () => setHidden((value) => !value);
  function changeCast(id, view, style = appearance) {
    if (!engine.current) return;
    if (id === selectedId && style === appearance) {
      choose(view);
      return;
    }
    const next = sceneCast(viewer, friends, id, style);
    setSelectedId(id);
    if (style !== appearance) {
      setAppearance(style);
      try {
        if (style === "auto") localStorage.removeItem(styleKey);
        else localStorage.setItem(styleKey, style);
      } catch {
        /* Session-only appearance is still usable. */
      }
    }
    setMarkers([]);
    engine.current.setCast(next.members, view);
  }
  function stepGroup(direction) {
    const offset = (page + direction + pages) % pages;
    changeCast(friends[offset * friendsPerView].id, "together");
  }
  function visit(id) {
    changeCast(id, "all");
  }
  useEffect(() => {
    latest.current = { members, visit, modes };
  });

  useEffect(() => {
    const oldTitle = document.title;
    document.title = "Природа реальности · РОЛЛАПП";
    const change = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", change);
    return () => {
      document.title = oldTitle;
      document.removeEventListener("fullscreenchange", change);
      if (document.fullscreenElement === document.documentElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const surface = canvas.current;
    function failure(error) {
      if (signal.aborted) return;
      controller.abort();
      engine.current = null;
      setAudible(false);
      setGuide(false);
      if (tip.current) tip.current.hidden = true;
      setHidden(false);
      setBackend("");
      if (!compatibility && surface.dataset.backend === "WebGPU") {
        setCompatibility(true);
      } else {
        console.warn("Не удалось открыть 3D-сцену", error);
        setFailed(true);
      }
    }
    async function start() {
      if (signal.aborted) return;
      const scene = await createScene(surface, {
        signal,
        compatibility,
        members: latest.current.members,
        onMarkers(markers) {
          setMarkers((previous) => (!markers.length && !previous.length ? previous : markers));
        },
        onPick: (id) => latest.current.visit(id),
        onFailure: failure,
        onMode(id) {
          setMode(id);
          audio.current?.chime(id);
        },
        onHover(id, x, y) {
          const node = tip.current;
          if (!node) return;
          node.hidden = !id;
          if (!id) return;
          node.textContent = typeof id === "object" ? id.name : latest.current.modes[id] || latest.current.modes.soul;
          node.style.left = Math.max(8, Math.min(innerWidth - node.offsetWidth - 8, x + 14)) + "px";
          node.style.top = Math.max(8, y - 51) + "px";
        },
      });
      if (signal.aborted) return;
      engine.current = scene;
      setMode("all");
      setPaused(scene.paused);
      setBackend(surface.dataset.backend);
    }
    // A StrictMode mount can be superseded before the browser acquires a GPU device.
    queueMicrotask(() => start().catch(failure));
    return () => {
      controller.abort();
      engine.current = null;
      audio.current?.dispose();
      audio.current = null;
    };
  }, [attempt, compatibility]);

  useEffect(() => {
    engine.current?.suspend(guide || peopleOpen);
    if (guide || peopleOpen || !backend) return;
    function keydown(event) {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        !engine.current ||
        document.querySelector('[data-slot="select-content"][data-open], [data-slot="dialog-content"][data-open]')
      )
        return;
      const key = event.key;
      if (key === "Escape") {
        if (hidden) setHidden(false);
        else {
          setChapter(-1);
          choose("all");
        }
      } else if (/^[1-8]$/.test(key)) choose(shortcuts[Number(key) - 1]);
      else if (key === "0") choose("all");
      else if (["h", "р"].includes(key.toLowerCase())) hide();
      else if (["?", "i", "ш"].includes(key.toLowerCase())) setGuide(true);
      else if (key === "+" || key === "=") engine.current.changeZoom(0.88);
      else if (key === "-") engine.current.changeZoom(1 / 0.88);
      else if (event.target.closest("button, [role=combobox]")) return;
      else if (key === " ") pause();
      else if (key.startsWith("Arrow")) {
        const f = innerHeight / 32;
        engine.current.rotate(
          ((key === "ArrowRight") - (key === "ArrowLeft")) * f,
          ((key === "ArrowDown") - (key === "ArrowUp")) * f,
        );
      } else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [backend, guide, hidden, peopleOpen]);

  async function toggleAudio() {
    try {
      const player = (audio.current ??= soundscape());
      const enabled = await player.toggle(mode);
      if (audio.current === player) setAudible(enabled);
    } catch {
      setAudioError(true);
    }
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setHidden(true);
    }
  }

  return (
    <main
      className="reality-page rollapp-body"
      aria-label="Природа реальности"
      data-mode={mode}
      data-story={part ? "" : undefined}
      data-personal={viewer ? "" : undefined}
      data-hidden={hidden || undefined}
    >
      <div className="reality-world">
        <canvas
          ref={canvas}
          key={attempt + Number(compatibility)}
          className="reality-scene"
          aria-label={
            viewer
              ? "Вы на площади. Светящиеся нити соединяют людей с монадами и общим источником."
              : "Дворцовая площадь и два человека. Светящиеся нити соединяют людей с монадами и общим источником."
          }
        />
      </div>
      {!backend && (
        <div role="status" className="reality-status">
          {failed ? (
            <>
              <img src={poster} alt="Иллюстрация модели на площади" />
              <p>Сцена не загрузилась. Проверьте соединение и поддержку WebGPU или WebGL 2.</p>
              <ControlBar>
                <Button
                  type="button"
                  onClick={() => {
                    setFailed(false);
                    setAttempt((value) => value + 1);
                  }}
                >
                  Повторить
                </Button>
              </ControlBar>
            </>
          ) : (
            <>
              <Spinner aria-hidden="true" />
              Загружаем сцену…
            </>
          )}
        </div>
      )}
      <ControlBar as="header" className="reality-tools">
        {!hidden && (
          <>
            <Tool icon={ArrowLeft} label="Назад в РОЛЛАПП" onClick={back} />
            {viewer && backend && <Tool icon={UsersRound} label="Люди в сцене" onClick={() => setPeopleOpen(true)} />}
            <h1 className="text-xl font-semibold">Природа реальности</h1>
          </>
        )}
        {backend && (
          <div className="ml-auto flex gap-2">
            {!hidden && (
              <>
                <Tool data-info="" icon={Info} label="О модели" onClick={() => setGuide(true)} />
                <Tool
                  icon={audible ? Volume2 : VolumeX}
                  label={audioError ? "Звук недоступен" : audible ? "Выключить звук" : "Включить звук"}
                  disabled={audioError}
                  onClick={toggleAudio}
                />
                <Tool icon={paused ? Play : Pause} label={paused ? "Продолжить" : "Пауза"} onClick={pause} />
                {document.fullscreenEnabled && (
                  <Tool
                    data-fullscreen=""
                    icon={full ? Minimize : Maximize}
                    label={full ? "Выйти из полного экрана" : "На весь экран"}
                    onClick={fullscreen}
                  />
                )}
              </>
            )}
            <Tool
              icon={hidden ? Eye : EyeOff}
              label={hidden ? "Показать управление" : "Скрыть управление"}
              onClick={hide}
            />
          </div>
        )}
      </ControlBar>
      {backend && !hidden && (
        <>
          {viewer && (
            <>
              <PeopleDialog
                open={peopleOpen}
                onOpenChange={setPeopleOpen}
                viewer={viewer}
                friends={friends}
                selectedId={selectedId}
                onPick={(id) => changeCast(id, "all")}
                onTogether={() => choose("together")}
                appearance={appearance}
                onAppearance={(style) => changeCast(selectedId, mode, style)}
              />
              <ControlBar className="reality-people" aria-label="Персонажи">
                {markers.map(({ index, x, y }) => {
                  const person = members[index];
                  if (!person) return null;
                  const label = index ? person.name : `Вы · ${person.name}`;
                  return (
                    <Button
                      type="button"
                      key={person.id}
                      variant="outline"
                      className="reality-person"
                      data-person={index}
                      title={label}
                      aria-label={label}
                      style={{ "--person-x": x + "px", "--person-y": y + "px" }}
                      onClick={() => (index < 2 ? choose(index ? "man" : "woman") : visit(person.id))}
                    >
                      <Avatar user={person} size="sm" aria-hidden="true" />
                      <span className="truncate text-xs">{index ? person.name.split(" ")[0] : "Вы"}</span>
                    </Button>
                  );
                })}
              </ControlBar>
            </>
          )}
          {!part && mode === "all" && (
            <ControlBar className="reality-start">
              <Button variant="outline" onClick={() => tell(0)}>
                Смотреть историю
              </Button>
            </ControlBar>
          )}
          {!part && meaning[mode] && (
            <section className="reality-meaning" aria-live="polite">
              <p>{meaning[mode]}</p>
              {mode !== "spirit" && (!viewer || friend) && (
                <ControlBar>
                  <Button variant="outline" onClick={() => choose(mode === "soul" ? "soulMan" : "soul")}>
                    {viewer
                      ? mode === "soul"
                        ? "К другу"
                        : "К себе"
                      : mode === "soul"
                        ? "Перейти к мужчине"
                        : "Перейти к женщине"}
                  </Button>
                </ControlBar>
              )}
            </section>
          )}
          {part ? (
            <section className="reality-story flex flex-col items-center gap-2 rounded-3xl bg-background/95 p-3 text-center text-foreground">
              <div aria-live="polite">
                <strong>{part[1]}</strong>
                <p>{part[2]}</p>
              </div>
              <ControlBar className="flex items-center gap-2">
                <Tool label="Предыдущая глава" icon={ChevronLeft} onClick={() => tell(chapter - 1)} />
                <span>
                  {chapter + 1} / {chapters.length}
                </span>
                <Tool label="Следующая глава" icon={ChevronRight} onClick={() => tell(chapter + 1)} />
                <Button variant="outline" onClick={() => tell(-1)}>
                  Выйти
                </Button>
              </ControlBar>
            </section>
          ) : (
            <div className="reality-navigation">
              {mode === "together" && pages > 1 && (
                <ControlBar className="reality-groups flex items-center gap-2" aria-label="Группы друзей">
                  <Tool icon={ChevronLeft} label="Предыдущая группа" onClick={() => stepGroup(-1)} />
                  <span className="text-white" aria-live="polite">
                    {page + 1} / {pages}
                  </span>
                  <Tool icon={ChevronRight} label="Следующая группа" onClick={() => stepGroup(1)} />
                </ControlBar>
              )}
              <ViewControls mode={mode} choose={choose} modes={modes} />
              <ControlBar className="reality-zoom" aria-label="Масштаб">
                <Tool icon={Minus} label="Отдалить" onClick={() => engine.current?.changeZoom(1 / 0.85)} />
                <Tool icon={RotateCcw} label="Вернуть камеру" onClick={() => choose(mode)} />
                <Tool icon={Plus} label="Приблизить" onClick={() => engine.current?.changeZoom(0.85)} />
              </ControlBar>
            </div>
          )}
          <Guide personal={Boolean(viewer)} backend={backend} open={guide} onOpenChange={setGuide} />
        </>
      )}
      <span ref={tip} hidden className="reality-tip text-xs" />
    </main>
  );
}
