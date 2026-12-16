import { useEffect, useRef, useState } from 'react';
import { Camera, Images, LoaderCircle, RotateCcw, Settings, X } from 'lucide-react';
import { api } from '@/modules/runtime/api.js';
import { useUserStories } from '@/hooks/use-user-stories';
import { Button } from '@/components/ui/button';
import { AvatarButton } from './profile-avatar.jsx';
import { StoryPlayer } from './story-player.jsx';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerDescription, DrawerFooter } from '@/components/form-surface';
import '../../components/stories.css';

const MAX_SECONDS = 60;
export function StoryAvatar({ user, own = false, onEditProfile, children, className = '' }) {
  const { stories, loadError } = useUserStories(user?.username);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('record');
  const [storyId, setStoryId] = useState(null);
  const [error, setError] = useState('');
  const [blob, setBlob] = useState(null);
  const [preview, setPreview] = useState('');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const video = useRef(null);
  const stream = useRef(null);
  const recorder = useRef(null);
  const timer = useRef(null);
  const clock = useRef(null);
  const generation = useRef(0);
  const cameraPending = useRef(false);
  const fileInput = useRef(null);
  const fileIntent = useRef(null);
  const pendingProfile = useRef(false);
  const index = Math.max(0, stories.findIndex(story => story.id === storyId));
  const viewing = mode === 'view';
  function releaseCamera() {
    clearTimeout(timer.current); clearInterval(clock.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => {
    if (!open) {
      generation.current++;
      releaseCamera(); setRecording(false); setBlob(null); setError('');
    }
    return () => {
      generation.current++;
      cameraPending.current = false;
      releaseCamera();
    };
  }, [open]);
  useEffect(() => { setOpen(false); }, [user?.id, user?.username, own]);
  useEffect(() => {
    if (!blob) { setPreview(''); return; }
    const url = URL.createObjectURL(blob); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  useEffect(() => {
    const stopWhenHidden = () => {
      if (!document.hidden) return;
      if (cameraPending.current) {
        generation.current++;
        cameraPending.current = false;
        setBusy(false);
      }
      releaseCamera();
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => document.removeEventListener('visibilitychange', stopWhenHidden);
  }, []);
  const start = async () => {
    setError(''); setBlob(null); setBusy(true);
    const intent = ++generation.current;
    cameraPending.current = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Камера в этом браузере недоступна. Выберите готовое видео.');
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } }, audio: true });
      if (intent !== generation.current || document.hidden) { media.getTracks().forEach(track => track.stop()); return; }
      stream.current = media;
      video.current.srcObject = media;
      await video.current.play();
      if (intent !== generation.current || document.hidden) { media.getTracks().forEach(track => track.stop()); return; }
      const mimeType = ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
      const instance = new MediaRecorder(media, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 2_000_000 });
      recorder.current = instance;
      const chunks = [];
      let deadline;
      let ticker;
      instance.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      instance.onstop = () => {
        if (intent === generation.current) {
          const result = new Blob(chunks, { type: instance.mimeType });
          if (result.size) setBlob(result);
          else setError('Видео не записалось. Попробуйте ещё раз.');
          setRecording(false);
        }
        clearTimeout(deadline); clearInterval(ticker);
        media.getTracks().forEach(track => track.stop());
        if (stream.current === media) { stream.current = null; if (video.current) video.current.srcObject = null; }
      };
      instance.onerror = () => {
        if (intent !== generation.current) return;
        generation.current++;
        cameraPending.current = false;
        setError('Запись прервана. Попробуйте ещё раз.');
        setRecording(false);
        setBusy(false);
        releaseCamera();
      };
      instance.start(250); setRecording(true); setSeconds(0);
      const started = performance.now();
      clock.current = ticker = setInterval(() => setSeconds(Math.min(MAX_SECONDS, Math.floor((performance.now() - started) / 1000))), 100);
      timer.current = deadline = setTimeout(releaseCamera, MAX_SECONDS * 1000);
    } catch (cause) {
      if (intent === generation.current) {
        releaseCamera();
        setError(cause.name === 'NotAllowedError' ? 'Разрешите доступ к камере и микрофону или выберите готовое видео.' : cause.message || 'Камера недоступна. Выберите готовое видео.');
      }
    } finally {
      if (intent === generation.current) {
        cameraPending.current = false;
        setBusy(false);
      }
    }
  };
  const publish = async () => {
    setBusy(true); setError('');
    const intent = generation.current;
    try {
      await api.uploadStory(blob);
      window.dispatchEvent(new Event('rollapp:stories'));
      if (intent === generation.current) setOpen(false);
    } catch (cause) { if (intent === generation.current) setError(cause.message); }
    finally { if (intent === generation.current) setBusy(false); }
  };
  const actionLabel = recording ? 'Остановить' : blob ? (busy ? 'Публикуем…' : 'Опубликовать') : (busy ? 'Открываем камеру…' : 'Записать');

  return <>
    <AvatarButton className={`story-avatar ${stories.length ? 'story-avatar--active' : ''} ${className}`}
      aria-label={own ? (stories.length ? 'Посмотреть или добавить сторис' : 'Записать сторис') : `Сторис ${user.name}`}
      title={own ? 'Сторис · до 1 минуты' : 'Посмотреть сторис'}
      onClick={() => { setStoryId(stories[0]?.id ?? null); setMode(stories.length || !own ? 'view' : 'record'); setBusy(false); setOpen(true); }}>
      {children}
    </AvatarButton>
    <Drawer open={open} onOpenChange={setOpen} onAfterClose={() => { if (pendingProfile.current) { pendingProfile.current = false; onEditProfile?.(); } }}>
      <DrawerContent className="story-surface rollapp-body">
        <form className="story-form" onSubmit={event => {
          event.preventDefault();
          if (busy || !own) return;
          if (viewing) { setMode('record'); setError(''); }
          else if (recording) releaseCamera();
          else if (blob) publish();
          else start();
        }}>
        <DrawerHeader className="story-header">
          <DrawerTitle className="text-2xl wrap-anywhere">{viewing ? `Сторис · ${user.name}` : 'Новая сторис'}</DrawerTitle>
          <DrawerDescription className={viewing ? 'sr-only' : 'text-xs'}>{viewing ? 'Доступна в течение 24 часов после публикации' : 'Публичная · на 24 часа'}</DrawerDescription>
        </DrawerHeader>
        <div className="story-body">
          {(viewing ? loadError : error) && <p className="story-error" role="alert">{viewing ? loadError : error}</p>}
          {viewing ? stories.length > 0 ? open && <StoryPlayer stories={stories} index={index} onNavigate={direction => {
            const next = stories[index + direction];
            if (next) setStoryId(next.id);
          }} /> : !loadError && <p className="story-empty">Активных сторис пока нет.</p> : <>
            <div className="story-stage" data-composer-state={recording ? 'recording' : blob ? 'preview' : busy ? 'opening' : 'ready'}>
              <video hidden={!recording && !busy && !preview} ref={video} src={preview || undefined} className="story-video" muted={!preview} controls={!!preview} playsInline
                onTimeUpdate={event => { if (preview && event.currentTarget.currentTime >= MAX_SECONDS) event.currentTarget.pause(); }} />
              {!recording && !blob && <div className="story-camera">
                <div className="story-camera__reticle">{busy ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Camera aria-hidden="true" />}</div>
                <p role={busy ? 'status' : undefined}>{busy ? 'Открываем камеру…' : 'Запишите или выберите видео'}</p>
              </div>}
              <div className="story-stage__top">
                {recording && <progress className="story-recording-progress" aria-label="Длительность записи" max={MAX_SECONDS} value={seconds} />}
                <span className="story-stage__badge text-xs">
                  {recording ? <><span className="story-recording-dot" /> 0{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} / 01:00</>
                    : blob ? 'Предпросмотр · первые 60 сек' : 'До 60 сек'}
                </span>
              </div>
            </div>
            <input ref={fileInput} type="file" accept="video/mp4,video/webm,video/quicktime" className="sr-only" hidden onChange={event => {
              const file = event.target.files?.[0]; event.target.value = '';
              if (!file || fileIntent.current !== generation.current) return;
              fileIntent.current = null;
              if (!file.size) { setError('Выбранный файл пуст.'); return; }
              if (file.size > 25 * 1024 * 1024) { setError('Выберите видео не больше 25 МБ.'); return; }
              setBlob(file); setError('');
            }} />
          </>}
        </div>
        <DrawerFooter>
          {own && viewing && <Button type="submit" className="flex-1">Добавить сторис</Button>}
          {own && !viewing && <>
            {!recording && <Button type="button" data-control-icon size="icon" variant="outline" aria-label={blob ? 'Начать заново' : 'Выбрать видео'} title={blob ? 'Начать заново' : 'Выбрать видео'} disabled={busy} onClick={() => { if (blob) { setBlob(null); setError(''); } else { fileIntent.current = generation.current; fileInput.current?.click(); } }}>
              {blob ? <RotateCcw /> : <Images />}</Button>}
            <Button type="submit" className="flex-1" disabled={busy} aria-label={actionLabel}>
              {busy && !blob ? 'Камера…' : actionLabel}
            </Button>
          </>}
          {own && onEditProfile && !recording && !blob && <Button type="button" data-control-icon size="icon" variant="outline" disabled={busy} aria-label="Редактировать профиль" title="Редактировать профиль" onClick={() => { pendingProfile.current = true; setOpen(false); }}><Settings /></Button>}
          <Button type="button" data-control-icon size="icon" className="hidden md:inline-flex" variant="outline" aria-label="Закрыть" title="Закрыть" onClick={() => setOpen(false)}><X /></Button>
        </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  </>;
}
