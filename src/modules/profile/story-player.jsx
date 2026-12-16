import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { ControlBar } from '@/components/control-bar';
import { Button } from '@/components/ui/button';

const HOLD_DELAY = 180;
const TAP_TOLERANCE = 12;
const SWIPE_DISTANCE = 56;

export function StoryPlayer({ stories, index, onNavigate }) {
  const current = stories[index];
  const video = useRef(null);
  const gesture = useRef(null);
  const [muted, setMuted] = useState(true);
  const [playback, setPlayback] = useState(null);
  const active = playback?.id === current.id ? playback : null;

  function sync(event, extra) {
    const media = event.currentTarget;
    setPlayback(previous => ({
      id: current.id,
      progress: Number.isFinite(media.duration) && media.duration > 0
        ? Math.min(media.currentTime / media.duration, 1)
        : 0,
      playing: !media.paused && !media.ended,
      waiting: media.readyState < media.HAVE_CURRENT_DATA,
      failed: Boolean(media.error),
      blocked: previous?.id === current.id && previous.blocked,
      ...extra,
    }));
  }

  const syncProgress = event => sync(event);

  function play(media) {
    if (media.ended) media.currentTime = 0;
    media.play().catch(() => {});
  }

  useEffect(() => {
    const media = video.current;
    let alive = true;
    if (!document.hidden) {
      media.play().catch(() => {
        if (alive && media.paused) {
          setPlayback(previous => ({ ...(previous?.id === current.id && previous), id: current.id, blocked: true }));
        }
      });
    }
    function clearGesture() {
      clearTimeout(gesture.current?.timer);
      gesture.current = null;
    }
    function pauseWhenHidden() {
      if (!document.hidden) return;
      clearGesture();
      media.pause();
    }
    document.addEventListener('visibilitychange', pauseWhenHidden);
    window.addEventListener('blur', clearGesture);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      window.removeEventListener('blur', clearGesture);
      clearGesture();
      media.pause();
    };
  }, [current.id]);

  function startGesture(event) {
    if (event.button !== 0 || !event.isPrimary || gesture.current) return;
    const media = video.current;
    const { pointerId, clientX, clientY } = event;
    const surface = event.currentTarget;
    const intent = { pointerId, clientX, clientY, held: false, resume: false };
    gesture.current = intent;
    surface.setPointerCapture(pointerId);
    intent.timer = setTimeout(() => {
      intent.held = true;
      intent.resume = !media.paused;
      if (intent.resume) media.pause();
    }, HOLD_DELAY);
  }

  function moveGesture(event) {
    const intent = gesture.current;
    if (intent?.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - intent.clientX, event.clientY - intent.clientY) > TAP_TOLERANCE) {
      intent.moved = true;
      clearTimeout(intent.timer);
    }
  }

  function finishGesture(event, cancelled = false) {
    const intent = gesture.current;
    if (intent?.pointerId !== event.pointerId) return;
    gesture.current = null;
    clearTimeout(intent.timer);

    if (intent.held) {
      if (intent.resume && !document.hidden) play(video.current);
      return;
    }
    if (cancelled) return;
    const dx = event.clientX - intent.clientX;
    const dy = event.clientY - intent.clientY;
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) {
      onNavigate(dx > 0 ? -1 : 1);
    } else if (!intent.moved && Math.hypot(dx, dy) <= TAP_TOLERANCE) {
      const { left, width } = event.currentTarget.getBoundingClientRect();
      onNavigate(event.clientX - left < width / 2 ? -1 : 1);
    }
  }

  const PlayIcon = active?.playing ? Pause : active?.progress === 1 ? RotateCcw : Play;
  const SoundIcon = muted ? VolumeX : Volume2;
  const playbackLabel = active?.playing ? 'Пауза' : active?.progress === 1 ? 'Повторить' : 'Воспроизвести';
  const soundLabel = muted ? 'Включить звук' : 'Выключить звук';

  return <>
    <div className="story-stage story-stage--player" data-story-id={current.id}>
      <video key={current.id} ref={video} src={current.videoUrl} className="story-video" muted={muted} playsInline
        onTimeUpdate={syncProgress} onWaiting={syncProgress} onCanPlay={syncProgress} onPause={syncProgress}
        onPlaying={event => sync(event, { blocked: false })}
        onEnded={event => { sync(event); onNavigate(1); }}
        onError={syncProgress} />
      <div className="story-player__gesture" data-base-ui-swipe-ignore="" aria-hidden="true"
        onPointerDown={startGesture} onPointerMove={moveGesture} onPointerUp={finishGesture}
        onPointerCancel={event => finishGesture(event, true)} onLostPointerCapture={event => finishGesture(event, true)} />
      <div className="story-stage__top story-player__segments" aria-hidden="true">
        {stories.map((story, position) => <span key={story.id} className="story-player__segment">
          <span style={{ transform: `scaleX(${position < index ? 1 : position === index ? active?.progress ?? 0 : 0})` }} />
        </span>)}
      </div>
      {active?.failed && <p className="story-stage__message" role="alert">Сторис недоступна или срок её действия истёк.</p>}
      {active?.blocked && !active.failed && <p className="story-stage__message" role="status">Нажмите «Воспроизвести», чтобы начать просмотр.</p>}
      {(!active || active.waiting) && !active?.failed && !active?.blocked && <div className="story-player__loading" role="status">
        <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
        <span className="sr-only">Загружаем сторис…</span>
      </div>}
    </div>
    <ControlBar className="story-player__actions" aria-label="Управление сторис"
      onKeyDown={event => {
        if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          onNavigate(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}>
      <Button type="button" data-control-icon size="icon" variant="outline" aria-label="Предыдущая сторис"
        disabled={index === 0} onClick={() => onNavigate(-1)}><ChevronLeft /></Button>
      <Button type="button" data-control-icon size="icon" variant="outline" aria-label={playbackLabel} title={playbackLabel}
        disabled={active?.failed} onClick={() => video.current.paused ? play(video.current) : video.current.pause()}><PlayIcon /></Button>
      <Button type="button" data-control-icon size="icon" variant="outline" aria-label={soundLabel} title={soundLabel}
        disabled={active?.failed} onClick={() => setMuted(!muted)}><SoundIcon /></Button>
      <Button type="button" data-control-icon size="icon" variant="outline" aria-label="Следующая сторис"
        disabled={index === stories.length - 1} onClick={() => onNavigate(1)}><ChevronRight /></Button>
    </ControlBar>
    <span className="sr-only" aria-live="polite">Сторис {index + 1} из {stories.length}</span>
  </>;
}
