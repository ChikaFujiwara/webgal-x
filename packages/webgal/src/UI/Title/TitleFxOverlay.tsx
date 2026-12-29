import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { WebGAL } from '@/Core/WebGAL';
import { ITitleFxLogoItem } from '@/Core/Modules/titleFx';
import { startScene } from '@/Core/controller/gamePlay/startContinueGame';
import { bgmController } from '@/Core/controller/stage/bgmController';
import styles from './titleFx.module.scss';

type SequenceStep =
  | { kind: 'image'; src: string; durationMs: number; background?: string; voice?: string }
  | { kind: 'video'; src: string; hintSuffix?: string; voice?: string };

export function TitleFxOverlay() {
  const dispatch = useDispatch();
  const GUIState = useSelector((state: RootState) => state.GUI);
  const [fxVersion, setFxVersion] = useState(0);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<SequenceStep[]>([]);
  const [stepIdx, setStepIdx] = useState(0);
  const [hintSuffix, setHintSuffix] = useState('');
  const pendingVoiceRef = useRef<string | undefined>(undefined);
  const launchFirstSceneAfterRef = useRef(false);
  const hasTriggeredEnterRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const onUpdated = () => setFxVersion((v) => v + 1);
    const evt = WebGAL.titleFxManager.getEventName();
    window.addEventListener(evt, onUpdated);
    return () => window.removeEventListener(evt, onUpdated);
  }, []);

  const setEngineBgmMuted = (muted: boolean) => {
    bgmController.setExternalMute('title-fx', muted);
  };

  const finishSequence = useCallback(() => {
    setRunning(false);
    setSteps([]);
    setStepIdx(0);
    setEngineBgmMuted(false);
    WebGAL.titleFxManager.markIntroSeen();
    WebGAL.gameplay.suppressPanicUntil = Date.now() + 350;
    const voice = pendingVoiceRef.current;
    pendingVoiceRef.current = undefined;
    const shouldLaunchFirst = launchFirstSceneAfterRef.current;
    launchFirstSceneAfterRef.current = false;
    const data = WebGAL.titleFxManager.getData();
    if (shouldLaunchFirst && data?.firstLaunchScene) {
      WebGAL.titleFxManager.markFirstLaunchSceneSeen();
      startScene(data.firstLaunchScene);
      return;
    }
    WebGAL.titleFxManager.playGreetVoice(voice);
  }, []);

  const startOpeningSequence = useCallback((options: {
    showLogos: boolean;
    includeOp?: boolean;
    greetAfter: boolean;
    launchFirstSceneAfter?: boolean;
  }) => {
    const data = WebGAL.titleFxManager.getData();
    if (!data) return;

    const seq: SequenceStep[] = [];
    let overrideVoice: string | undefined;

    if (options.showLogos) {
      const logos: ITitleFxLogoItem[] = WebGAL.titleFxManager.getLogos();
      for (const item of logos) {
        if (item.type === 'video') {
          seq.push({ kind: 'video', src: item.src });
        } else {
          seq.push({
            kind: 'image',
            src: item.src,
            durationMs: item.durationMs ?? 1050,
            background: item.background || '#ffffff',
          });
        }
      }

      const pair = WebGAL.titleFxManager.pickRandomLogoPair();
      if (pair) {
        const playDuringLogo = Boolean(pair.voice && (pair.playVoiceDuringLogo ?? data.playVoiceDuringLogo));
        const stepVoice = playDuringLogo ? pair.voice : undefined;
        if (pair.video) {
          seq.push({
            kind: 'video',
            src: pair.video,
            hintSuffix: pair.name ? ` (${pair.name})` : '',
            voice: stepVoice,
          });
        } else if (pair.image) {
          seq.push({
            kind: 'image',
            src: pair.image,
            durationMs: pair.durationMs ?? 1200,
            voice: stepVoice,
          });
        }
        if (pair.voice && !playDuringLogo) {
          overrideVoice = pair.voice;
        }
      }
    }

    const shouldSkipOpForFirstScene = Boolean(options.launchFirstSceneAfter && data.firstLaunchScene);
    if (options.includeOp !== false && !shouldSkipOpForFirstScene) {
      const op = WebGAL.titleFxManager.getActiveOpening();
      if (op && op.video) {
        seq.push({ kind: 'video', src: op.video });
      }
    }

    if (seq.length === 0) {
      if (shouldSkipOpForFirstScene && data.firstLaunchScene) {
        WebGAL.titleFxManager.markFirstLaunchSceneSeen();
        startScene(data.firstLaunchScene);
        return;
      }
      if (options.greetAfter) {
        WebGAL.titleFxManager.playGreetVoice(overrideVoice);
      }
      return;
    }

    dispatch(setVisibility({ component: 'isShowLogo', visibility: false }));
    pendingVoiceRef.current = options.greetAfter ? overrideVoice : undefined;
    launchFirstSceneAfterRef.current = shouldSkipOpForFirstScene;
    setHintSuffix(seq[0].kind === 'video' ? seq[0].hintSuffix || '' : '');
    setSteps(seq);
    setStepIdx(0);
    setRunning(true);
  }, [dispatch]);

  // Trigger intro sequence once when player enters the game from the starter splash
  useEffect(() => {
    if (!GUIState.isEnterGame || hasTriggeredEnterRef.current) return;
    if (!WebGAL.titleFxManager.hasTitleFx()) return;
    hasTriggeredEnterRef.current = true;

    const data = WebGAL.titleFxManager.getData();
    const onlyFirst = data?.playOpOnlyFirstTime !== false;
    const seen = WebGAL.titleFxManager.hasSeenIntro();
    const shouldRunFirstScene = Boolean(
      data?.firstLaunchScene && !WebGAL.titleFxManager.hasSeenFirstLaunchScene(),
    );

    if (!seen || !onlyFirst || shouldRunFirstScene) {
      startOpeningSequence({
        showLogos: true,
        includeOp: !shouldRunFirstScene,
        greetAfter: !shouldRunFirstScene,
        launchFirstSceneAfter: shouldRunFirstScene,
      });
    } else if (data?.playLogosEveryTime) {
      startOpeningSequence({
        showLogos: true,
        includeOp: false,
        greetAfter: true,
        launchFirstSceneAfter: false,
      });
    } else {
      const timer = setTimeout(() => WebGAL.titleFxManager.playGreetVoice(), 350);
      return () => clearTimeout(timer);
    }
  }, [GUIState.isEnterGame, fxVersion, startOpeningSequence]);

  // Mute engine title BGM while overlay sequence runs
  useEffect(() => {
    if (!running) return;
    setEngineBgmMuted(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        finishSequence();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      setEngineBgmMuted(false);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [running, finishSequence]);

  // Advance sequence steps
  useEffect(() => {
    if (!running) return;
    const cur = steps[stepIdx];
    if (!cur) {
      finishSequence();
      return;
    }
    if (cur.voice) {
      WebGAL.titleFxManager.playGreetVoice(cur.voice);
    }
    if (cur.kind === 'image') {
      const t = setTimeout(() => {
        if (stepIdx + 1 < steps.length) {
          setStepIdx((i) => i + 1);
        } else {
          finishSequence();
        }
      }, cur.durationMs);
      return () => clearTimeout(t);
    }
    const vid = videoRef.current;
    if (vid) {
      vid.volume = WebGAL.titleFxManager.getEffectiveBgmVolume();
      vid.play().catch(() => {
        vid.muted = true;
        vid.play().catch(finishSequence);
      });
    }
  }, [running, steps, stepIdx, finishSequence]);

  const data = WebGAL.titleFxManager.getData();
  const activeOp = WebGAL.titleFxManager.getActiveOpening();
  const showCornerOpBtn =
    Boolean(data?.showReplayOpButton && activeOp && GUIState.showTitle && GUIState.isEnterGame && !running);

  const curStep = steps[stepIdx];
  const isShowingFx = running && Boolean(curStep);
  if (!showCornerOpBtn && !isShowingFx) return null;

  return createPortal(
    <>
      {showCornerOpBtn && (
        <button
          type="button"
          className={styles.opCornerBtn}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            startOpeningSequence({ showLogos: false, greetAfter: false });
          }}
        >
          🎬 {activeOp?.label || data?.replayOpButtonLabel || '播放 OP'}
        </button>
      )}
      {isShowingFx && curStep && (
        <div
          className={styles.fxOverlay}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            finishSequence();
          }}
        >
          {curStep.kind === 'image' ? (
            <img
              className={styles.fxSplash}
              style={{ background: curStep.background || '#ffffff', opacity: 1 }}
              src={curStep.src}
              alt=""
            />
          ) : (
            <video
              ref={videoRef}
              className={styles.fxVideo}
              src={curStep.src}
              playsInline
              preload="auto"
              onEnded={() => {
                if (stepIdx + 1 < steps.length) {
                  setStepIdx((i) => i + 1);
                } else {
                  finishSequence();
                }
              }}
              onError={finishSequence}
            />
          )}
          <div className={styles.fxHint}>点击或按 Esc / 空格 跳过{hintSuffix}</div>
        </div>
      )}
    </>,
    document.body,
  );
}
