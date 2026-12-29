import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { setGuiAsset, setVisibility } from '@/store/GUIReducer';
import { bgmController } from '@/Core/controller/stage/bgmController';
import { WebGAL } from '@/Core/WebGAL';
import {
  type GalleryManager,
  IGalleryBgmSection,
  IGalleryBgmTrack,
  IGalleryCgGroup,
  IGallerySceneReplay,
} from '@/Core/Modules/gallery';
import useSoundEffect from '@/hooks/useSoundEffect';
import useTrans from '@/hooks/useTrans';
import styles from './extraGallery.module.scss';

type GalleryTab = 'cg' | 'bgm' | 'scene';
type LoopMode = 'list' | 'one' | 'shuffle';

interface LightboxEntry {
  group: IGalleryCgGroup;
  visibleImages: string[];
  totalCount: number;
}

interface SavedTitleBgmState {
  src: string;
  wasPaused: boolean;
}

function fmtTime(sec: number): string {
  if (!sec || !isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ExtraGallery() {
  const gallery = WebGAL.galleryManager as GalleryManager;
  const dispatch = useDispatch();
  const t = useTrans('extra.');
  const { playSeClick, playSeEnter } = useSoundEffect();
  const optionData = useSelector((state: RootState) => state.userData.optionData);
  const showTitle = useSelector((state: RootState) => state.GUI.showTitle);

  const [version, setVersion] = useState(0);
  const [activeMode, setActiveMode] = useState<GalleryTab>(() => gallery.pendingOpenTab || 'cg');
  const [previewAllMode, setPreviewAllMode] = useState(false);
  const [activeCatId, setActiveCatId] = useState('all_cg');
  const [activeSceneCatId, setActiveSceneCatId] = useState('all_scenes');

  // Lightbox state
  const [lbOpen, setLbOpen] = useState(false);
  const [lbEntries, setLbEntries] = useState<LightboxEntry[]>([]);
  const [lbEntryIdx, setLbEntryIdx] = useState(0);
  const [lbDiffIdx, setLbDiffIdx] = useState(0);
  const [lbHudHidden, setLbHudHidden] = useState(false);
  const [lbRotated, setLbRotated] = useState(false);
  const [isPortraitViewport, setIsPortraitViewport] = useState(
    () => (typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false),
  );
  const lbTouchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lbSuppressClickUntilRef = useRef(0);

  // BGM state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const savedTitleStateRef = useRef<SavedTitleBgmState | null>(null);
  const [curTrackIdx, setCurTrackIdx] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopMode, setLoopMode] = useState<LoopMode>('list');
  const [keepAsTitleBgm, setKeepAsTitleBgm] = useState(false);
  const [bgmFilter, setBgmFilter] = useState('all');
  const [bgmQuery, setBgmQuery] = useState('');
  const [bgmCurTime, setBgmCurTime] = useState(0);
  const [bgmDuration, setBgmDuration] = useState(0);
  const [bgmVol, setBgmVol] = useState(() => Math.round((optionData.volumeMain * 0.01) * (optionData.bgmVolume * 0.01) * 100));

  const cgGridWrapRef = useRef<HTMLDivElement>(null);

  const data = gallery.getData();

  useEffect(() => {
    gallery.syncFromProgress().then(() => setVersion((v) => v + 1));
    const onUpdated = () => setVersion((v) => v + 1);
    const evt = gallery.getEventName();
    window.addEventListener(evt, onUpdated);
    return () => window.removeEventListener(evt, onUpdated);
  }, []);

  // Ensure initial active CG category exists if no event CG categories
  useEffect(() => {
    if (!data) return;
    const hasEventCg = data.cgCategories.some((c) => c.isEventCg !== false);
    if (!hasEventCg && data.cgCategories.length > 0 && activeCatId === 'all_cg') {
      setActiveCatId(data.cgCategories[0].id);
    }
  }, [data, activeCatId]);

  useEffect(() => {
    const updateOrientation = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortraitViewport(portrait);
      if (!portrait) {
        setLbRotated(false);
      }
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  const closeLightbox = useCallback(() => {
    setLbOpen(false);
    setLbRotated(false);
    setLbHudHidden(false);
  }, []);

  const closeGallery = useCallback(() => {
    playSeClick();
    if (lbOpen) {
      closeLightbox();
    }
    const audio = audioRef.current;
    if (keepAsTitleBgm && curTrackIdx >= 0 && data?.bgmTracks[curTrackIdx]) {
      const targetUrl = gallery.bgmUrl(data.bgmTracks[curTrackIdx].file);
      audio?.pause();
      dispatch(setGuiAsset({ asset: 'titleBgm', value: targetUrl }));
    } else if (audio && !audio.paused) {
      audio.pause();
    }
    bgmController.resumeFromExternal('extra-gallery');
    savedTitleStateRef.current = null;
    WebGAL.gameplay.suppressPanicUntil = Date.now() + 350;
    dispatch(setVisibility({ component: 'showExtra', visibility: false }));
  }, [playSeClick, lbOpen, closeLightbox, keepAsTitleBgm, curTrackIdx, data, dispatch, gallery]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      bgmController.resumeFromExternal('extra-gallery');
      savedTitleStateRef.current = null;
    };
  }, []);

  const cgStats = useMemo(() => {
    if (!data) return { unlocked: 0, total: 0 };
    let unlocked = 0;
    let total = 0;
    const eventCats = data.cgCategories.filter((c) => c.isEventCg !== false);
    const targetCats = eventCats.length > 0 ? eventCats : data.cgCategories;
    for (const c of targetCats) {
      total += c.groups.length;
      for (const g of c.groups) {
        if (g.images.some((img) => gallery.isCgUnlocked(img, previewAllMode))) {
          unlocked++;
        }
      }
    }
    return { unlocked, total };
  }, [data, previewAllMode, version]);

  const bgmStats = useMemo(() => {
    if (!data) return { unlocked: 0, total: 0 };
    const total = data.bgmTracks.length;
    const unlocked = data.bgmTracks.filter((tr) => gallery.isBgmUnlocked(tr.id, previewAllMode)).length;
    return { unlocked, total };
  }, [data, previewAllMode, version]);

  const sceneCategories = useMemo(() => gallery.getSceneCategories(), [data, version]);
  const hasScenes = sceneCategories.some((c) => c.items.length > 0);

  const sceneStats = useMemo(() => {
    let unlocked = 0;
    let total = 0;
    for (const cat of sceneCategories) {
      total += cat.items.length;
      for (const item of cat.items) {
        if (gallery.isSceneUnlocked(item, previewAllMode)) unlocked++;
      }
    }
    return { unlocked, total };
  }, [sceneCategories, previewAllMode, version]);

  const filteredCgGroups = useMemo(() => {
    if (!data) return [];
    if (activeCatId === 'all_cg') {
      const list: Array<IGalleryCgGroup & { catId: string }> = [];
      for (const c of data.cgCategories) {
        if (c.isEventCg !== false) {
          for (const g of c.groups) list.push({ ...g, catId: c.id });
        }
      }
      return list;
    }
    const cat = data.cgCategories.find((c) => c.id === activeCatId);
    return cat ? cat.groups.map((g) => ({ ...g, catId: cat.id })) : [];
  }, [data, activeCatId]);

  const unlockedLightboxEntries = useMemo<LightboxEntry[]>(() => {
    const res: LightboxEntry[] = [];
    for (const g of filteredCgGroups) {
      const vis = g.images.filter((img) => gallery.isCgUnlocked(img, previewAllMode));
      if (vis.length > 0) {
        res.push({ group: g, visibleImages: vis, totalCount: g.images.length });
      }
    }
    return res;
  }, [filteredCgGroups, previewAllMode, version]);

  const stepLightboxGroup = useCallback(
    (delta: number) => {
      if (!lbEntries.length) return;
      setLbEntryIdx((idx) => (idx + delta + lbEntries.length) % lbEntries.length);
      setLbDiffIdx(0);
    },
    [lbEntries.length],
  );

  const stepLightboxDiff = useCallback(
    (delta: number) => {
      const entry = lbEntries[lbEntryIdx];
      if (!entry) return;
      const next = lbDiffIdx + delta;
      if (next >= 0 && next < entry.visibleImages.length) {
        setLbDiffIdx(next);
      } else if (delta > 0) {
        stepLightboxGroup(1);
      } else if (delta < 0) {
        const prevIdx = (lbEntryIdx - 1 + lbEntries.length) % lbEntries.length;
        setLbEntryIdx(prevIdx);
        setLbDiffIdx(Math.max(0, lbEntries[prevIdx].visibleImages.length - 1));
      }
    },
    [lbEntries, lbEntryIdx, lbDiffIdx, stepLightboxGroup],
  );

  // BGM sections
  const bgmSections = useMemo<Array<{ id: string; name: string; match: (track: IGalleryBgmTrack) => boolean }>>(() => {
    if (!data) return [];
    if (Array.isArray(data.bgmSections) && data.bgmSections.length > 0) {
      return [
        { id: 'all', name: t('gallery.allTracks') || '全部曲目', match: () => true },
        ...data.bgmSections.map((sec: IGalleryBgmSection) => ({
          id: sec.id,
          name: sec.name,
          match: (tr: IGalleryBgmTrack) => {
            if (sec.matchRegex) {
              try {
                return new RegExp(sec.matchRegex, 'i').test(tr.id);
              } catch {
                return false;
              }
            }
            if (sec.matchPrefix) {
              return tr.id.toLowerCase().startsWith(sec.matchPrefix.toLowerCase());
            }
            if (sec.tag) {
              return (tr.tag || '').includes(sec.tag);
            }
            return true;
          },
        })),
      ];
    }
    return [{ id: 'all', name: t('gallery.allTracks') || '全部曲目', match: () => true }];
  }, [data, t]);

  const getUnlockedTrackIndices = useCallback(() => {
    if (!data) return [];
    const list: number[] = [];
    data.bgmTracks.forEach((tr, idx) => {
      if (gallery.isBgmUnlocked(tr.id, previewAllMode)) {
        list.push(idx);
      }
    });
    return list;
  }, [data, previewAllMode, version]);

  const pauseEngineBgm = useCallback(() => {
    if (!savedTitleStateRef.current) {
      savedTitleStateRef.current = {
        src: bgmController.getCurrentSrc(),
        wasPaused: !bgmController.isPlaying(),
      };
    }
    bgmController.pauseForExternal('extra-gallery');
  }, []);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = 'metadata';
      a.volume = Math.max(0, Math.min(1, bgmVol / 100));
      audioRef.current = a;
    }
    return audioRef.current;
  }, [bgmVol]);

  const playTrackByIndex = useCallback(
    (idx: number) => {
      if (!data || !data.bgmTracks[idx]) return;
      const track = data.bgmTracks[idx];
      if (!gallery.isBgmUnlocked(track.id, previewAllMode)) return;
      pauseEngineBgm();
      const audio = ensureAudio();
      setCurTrackIdx(idx);
      audio.src = gallery.bgmUrl(track.file);
      audio.currentTime = 0;
      audio.volume = Math.max(0, Math.min(1, bgmVol / 100));
      audio.play().catch(() => {});
    },
    [data, previewAllMode, pauseEngineBgm, ensureAudio, bgmVol],
  );

  const stepTrack = useCallback(
    (delta: number) => {
      const unlocked = getUnlockedTrackIndices();
      if (!unlocked.length) return;
      const pos = unlocked.indexOf(curTrackIdx);
      const nextPos = pos < 0 ? 0 : (pos + delta + unlocked.length) % unlocked.length;
      playTrackByIndex(unlocked[nextPos]);
    },
    [getUnlockedTrackIndices, curTrackIdx, playTrackByIndex],
  );

  const togglePlay = useCallback(() => {
    if (!data) return;
    if (curTrackIdx < 0 || !gallery.isBgmUnlocked(data.bgmTracks[curTrackIdx]?.id || '', previewAllMode)) {
      const unlocked = getUnlockedTrackIndices();
      if (unlocked.length > 0) playTrackByIndex(unlocked[0]);
      return;
    }
    const audio = ensureAudio();
    if (audio.paused) {
      pauseEngineBgm();
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [data, curTrackIdx, previewAllMode, getUnlockedTrackIndices, playTrackByIndex, ensureAudio, pauseEngineBgm]);

  useEffect(() => {
    const audio = ensureAudio();
    const onTime = () => {
      setBgmCurTime(audio.currentTime || 0);
      setBgmDuration(audio.duration || 0);
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => {
      if (loopMode === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else if (loopMode === 'shuffle') {
        const unlocked = getUnlockedTrackIndices();
        if (unlocked.length > 0) {
          playTrackByIndex(unlocked[Math.floor(Math.random() * unlocked.length)]);
        }
      } else {
        stepTrack(1);
      }
    };
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onTime);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onTime);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
    };
  }, [ensureAudio, loopMode, getUnlockedTrackIndices, playTrackByIndex, stepTrack]);

  // Keyboard shortcuts inside gallery / lightbox
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lbOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          WebGAL.gameplay.suppressPanicUntil = Date.now() + 350;
          closeLightbox();
        } else if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          stepLightboxDiff(1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          stepLightboxDiff(-1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          stepLightboxGroup(-1);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          stepLightboxGroup(1);
        }
        return;
      }
      if (e.key === 'Escape') {
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') return;
        e.preventDefault();
        e.stopPropagation();
        closeGallery();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lbOpen, stepLightboxDiff, stepLightboxGroup, closeLightbox, closeGallery]);

  if (!data) return null;

  const currentTrack = curTrackIdx >= 0 ? data.bgmTracks[curTrackIdx] : null;
  const activeLbEntry = lbEntries[lbEntryIdx];
  const activeLbImg = activeLbEntry ? activeLbEntry.visibleImages[lbDiffIdx] || activeLbEntry.visibleImages[0] : '';

  const filteredScenes =
    activeSceneCatId === 'all_scenes'
      ? sceneCategories.flatMap((c) => c.items.map((item) => ({ ...item, catName: c.name })))
      : (sceneCategories.find((c) => c.id === activeSceneCatId)?.items || []).map((item) => ({
          ...item,
          catName: '',
        }));

  const cgPct = cgStats.total > 0 ? Math.round((cgStats.unlocked / cgStats.total) * 100) : 0;
  const bgmPct = bgmStats.total > 0 ? Math.round((bgmStats.unlocked / bgmStats.total) * 100) : 0;
  const scenePct = sceneStats.total > 0 ? Math.round((sceneStats.unlocked / sceneStats.total) * 100) : 0;

  return createPortal(
    <>
      <div
        className={styles.overlay}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!lbOpen) closeGallery();
      }}
    >
      <div className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.brandTitle}>{data.title || t('title') || '鉴赏模式'}</span>
          <span className={styles.brandSub}>{data.subtitle || 'GALLERY & REPLAY COLLECTION'}</span>
        </div>

        <div className={styles.modeTabs}>
          <button
            type="button"
            className={`${styles.modeBtn} ${activeMode === 'cg' ? styles.modeBtnActive : ''}`}
            onClick={() => {
              playSeClick();
              setActiveMode('cg');
            }}
          >
            <span className={styles.modeLabel}>🖼️ {t('gallery.cgTab') || 'CG 鉴赏'}</span>
            <span className={styles.modeBadge}>
              {cgStats.unlocked} / {cgStats.total} ({cgPct}%)
            </span>
          </button>
          <button
            type="button"
            className={`${styles.modeBtn} ${activeMode === 'bgm' ? styles.modeBtnActive : ''}`}
            onClick={() => {
              playSeClick();
              setActiveMode('bgm');
            }}
          >
            <span className={styles.modeLabel}>🎵 {t('gallery.bgmTab') || 'BGM 鉴赏'}</span>
            <span className={styles.modeBadge}>
              {bgmStats.unlocked} / {bgmStats.total} ({bgmPct}%)
            </span>
          </button>
          {hasScenes && (
            <button
              type="button"
              className={`${styles.modeBtn} ${activeMode === 'scene' ? styles.modeBtnActive : ''}`}
              onClick={() => {
                playSeClick();
                setActiveMode('scene');
              }}
            >
              <span className={styles.modeLabel}>🎬 {t('gallery.sceneTab') || '场景回想'}</span>
              <span className={styles.modeBadge}>
                {sceneStats.unlocked} / {sceneStats.total} ({scenePct}%)
              </span>
            </button>
          )}
        </div>

        <div className={styles.headActions}>
          <button
            type="button"
            className={`${styles.lockModeBtn} ${previewAllMode ? styles.lockModeBtnPreview : ''}`}
            title={t('gallery.previewToggleTip') || '默认按存档与游玩进度锁定未见内容；点击可临时预览全部内容'}
            onClick={() => {
              playSeClick();
              setPreviewAllMode((v) => !v);
            }}
          >
            {previewAllMode
              ? `👁️ ${t('gallery.previewAll') || '全开预览中'}`
              : `🔒 ${t('gallery.byProgress') || '按存档进度'}`}
          </button>
          <button type="button" className={styles.closeBtn} onClick={closeGallery} onMouseEnter={playSeEnter}>
            <span className={styles.closeBtnFull}>✕ {t('gallery.close') || '返回 (Esc)'}</span>
            <span className={styles.closeBtnShort}>
              ✕ {(t('gallery.close') || '返回 (Esc)').replace(/\s*\(Esc\)\s*$/i, '') || '返回'}
            </span>
          </button>
        </div>
      </div>

      {activeMode === 'cg' && (
        <div className={styles.panel}>
          <div className={styles.cgCats}>
            {data.cgCategories.some((c) => c.isEventCg !== false) && (
              <button
                type="button"
                className={`${styles.catBtn} ${activeCatId === 'all_cg' ? styles.catBtnActive : ''}`}
                onClick={() => {
                  playSeClick();
                  setActiveCatId('all_cg');
                  if (cgGridWrapRef.current) cgGridWrapRef.current.scrollTop = 0;
                }}
              >
                <span>{t('gallery.allEventCg') || '全部事件 CG'}</span>
                <span className={styles.catCnt}>
                  {cgStats.unlocked}/{cgStats.total}
                </span>
              </button>
            )}
            {data.cgCategories
              .filter((c) => c.isEventCg !== false)
              .map((c) => {
                const u = c.groups.filter((g) =>
                  g.images.some((img) => gallery.isCgUnlocked(img, previewAllMode)),
                ).length;
                return (
                  <button
                    type="button"
                    key={c.id}
                    className={`${styles.catBtn} ${activeCatId === c.id ? styles.catBtnActive : ''}`}
                    onClick={() => {
                      playSeClick();
                      setActiveCatId(c.id);
                      if (cgGridWrapRef.current) cgGridWrapRef.current.scrollTop = 0;
                    }}
                  >
                    <span>{c.name}</span>
                    <span className={styles.catCnt}>
                      {u}/{c.groups.length}
                    </span>
                  </button>
                );
              })}
            {data.cgCategories.some((c) => c.isEventCg === false) && <div className={styles.catSep} />}
            {data.cgCategories
              .filter((c) => c.isEventCg === false)
              .map((c) => {
                const u = c.groups.filter((g) =>
                  g.images.some((img) => gallery.isCgUnlocked(img, previewAllMode)),
                ).length;
                return (
                  <button
                    type="button"
                    key={c.id}
                    className={`${styles.catBtn} ${activeCatId === c.id ? styles.catBtnActive : ''}`}
                    onClick={() => {
                      playSeClick();
                      setActiveCatId(c.id);
                      if (cgGridWrapRef.current) cgGridWrapRef.current.scrollTop = 0;
                    }}
                  >
                    <span>{c.name}</span>
                    <span className={styles.catCnt}>
                      {u}/{c.groups.length}
                    </span>
                  </button>
                );
              })}
          </div>

          <div className={styles.gridWrap} ref={cgGridWrapRef}>
            <div className={styles.cgGrid}>
              {filteredCgGroups.map((g) => {
                const vis = g.images.filter((img) => gallery.isCgUnlocked(img, previewAllMode));
                const locked = vis.length === 0;
                const total = g.images.length;
                const entryIdx = unlockedLightboxEntries.findIndex((e) => e.group.id === g.id);

                if (locked) {
                  return (
                    <div key={`${g.catId}_${g.id}`} className={`${styles.cgCard} ${styles.cgCardLocked}`}>
                      <div className={styles.thumbBox}>
                        <div className={styles.lockPlaceholder}>
                          <span className={styles.lockIcon}>🔒</span>
                          <span className={styles.lockText}>{t('gallery.locked') || '未解锁'}</span>
                        </div>
                      </div>
                      <div className={styles.cardFoot}>
                        <span className={styles.cardTitle}>{g.title.replace(/\s*\([^)]*\)/, '')}</span>
                        <span className={styles.cardCode}>0/{total}</span>
                      </div>
                    </div>
                  );
                }

                const cover = vis[0];
                return (
                  <div
                    key={`${g.catId}_${g.id}`}
                    className={styles.cgCard}
                    onMouseEnter={playSeEnter}
                    onClick={() => {
                      playSeClick();
                      setLbEntries(unlockedLightboxEntries);
                      setLbEntryIdx(Math.max(0, entryIdx));
                      setLbDiffIdx(0);
                      setLbHudHidden(false);
                      setLbRotated(false);
                      setLbOpen(true);
                    }}
                  >
                    <div className={styles.thumbBox}>
                      <img
                        className={styles.thumbImg}
                        loading="lazy"
                        decoding="async"
                        src={gallery.bgUrl(cover)}
                        alt={g.title}
                      />
                      {total > 1 && (
                        <span className={`${styles.diffBadge} ${vis.length < total ? styles.diffBadgePartial : ''}`}>
                          {vis.length} / {total} 差分
                        </span>
                      )}
                    </div>
                    <div className={styles.cardFoot}>
                      <span className={styles.cardTitle}>{g.title}</span>
                      <span className={styles.cardCode}>{g.id.toUpperCase()}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {activeMode === 'bgm' && (
        <div className={styles.panel}>
          <div className={styles.bgmLayout}>
            <div className={styles.bgmPlayerCard}>
              <div className={styles.bgmNowRow}>
                <div className={styles.bgmNowMeta}>
                  <span className={styles.bgmNowNo}>{currentTrack ? `#${currentTrack.no}` : 'BGM'}</span>
                  <span className={styles.bgmNowTitle}>
                    {currentTrack ? currentTrack.title : t('gallery.selectTrack') || '选择已解锁曲目开始播放'}
                  </span>
                  <span className={styles.bgmNowTag}>
                    {currentTrack?.tag || data.bgmSubtitle || 'Original SoundTrack'}
                  </span>
                </div>
                <div className={styles.bgmVolWrap}>
                  <span>🔊</span>
                  <input
                    type="range"
                    className={styles.bgmVolRange}
                    min={0}
                    max={100}
                    value={bgmVol}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setBgmVol(val);
                      if (audioRef.current) {
                        audioRef.current.volume = Math.max(0, Math.min(1, val / 100));
                      }
                    }}
                  />
                  <span className={styles.bgmVolVal}>{bgmVol}%</span>
                </div>
              </div>

              <div className={`${styles.bgmControlsRow} ${showTitle ? styles.bgmControlsHasPin : ''}`}>
                <button type="button" className={`${styles.bgmCtrlBtn} ${styles.bgmPrevBtn}`} onClick={() => stepTrack(-1)}>
                  ⏮ 上一曲
                </button>
                <button
                  type="button"
                  className={`${styles.bgmCtrlBtn} ${styles.bgmCtrlBtnPrimary} ${styles.bgmPlayBtn}`}
                  onClick={togglePlay}
                >
                  {isPlaying ? '⏸ 暂停' : '▶ 播放'}
                </button>
                <button type="button" className={`${styles.bgmCtrlBtn} ${styles.bgmNextBtn}`} onClick={() => stepTrack(1)}>
                  ⏭ 下一曲
                </button>
                <button
                  type="button"
                  className={`${styles.bgmCtrlBtn} ${styles.bgmLoopBtn}`}
                  onClick={() => setLoopMode((m) => (m === 'list' ? 'one' : m === 'one' ? 'shuffle' : 'list'))}
                >
                  {loopMode === 'list' ? '🔁 列表循环' : loopMode === 'one' ? '🔂 单曲循环' : '🔀 随机播放'}
                </button>
                <div className={styles.bgmSeekWrap}>
                  <span className={styles.bgmTime}>
                    {fmtTime(bgmCurTime)} / {fmtTime(bgmDuration)}
                  </span>
                  <input
                    type="range"
                    className={styles.bgmRange}
                    min={0}
                    max={1000}
                    value={bgmDuration > 0 && isFinite(bgmDuration) ? Math.round((bgmCurTime / bgmDuration) * 1000) : 0}
                    onChange={(e) => {
                      const audio = audioRef.current;
                      if (audio && audio.duration && isFinite(audio.duration)) {
                        audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
                      }
                    }}
                  />
                </div>
                {showTitle && (
                  <button
                    type="button"
                    className={`${styles.bgmCtrlBtn} ${styles.bgmPinBtn} ${keepAsTitleBgm ? styles.bgmCtrlBtnPin : ''}`}
                    title="退出鉴赏后继续在标题界面播放当前曲目"
                    onClick={() => setKeepAsTitleBgm((v) => !v)}
                  >
                    {keepAsTitleBgm ? '📌 已设为标题曲' : '📌 设为标题曲'}
                  </button>
                )}
              </div>
            </div>

            <div className={styles.bgmToolbar}>
              <div className={styles.bgmFilters}>
                {bgmSections.map((sec) => {
                  const allInSec = data.bgmTracks.filter(sec.match);
                  const unlInSec = allInSec.filter((tr) => gallery.isBgmUnlocked(tr.id, previewAllMode));
                  return (
                    <button
                      type="button"
                      key={sec.id}
                      className={`${styles.catBtn} ${bgmFilter === sec.id ? styles.catBtnActive : ''}`}
                      onClick={() => setBgmFilter(sec.id)}
                    >
                      <span>{sec.name}</span>
                      <span className={styles.catCnt}>
                        {unlInSec.length}/{allInSec.length}
                      </span>
                    </button>
                  );
                })}
              </div>
              <input
                type="search"
                className={styles.bgmSearch}
                placeholder={t('gallery.searchBgm') || '搜索已解锁曲名 / 编号…'}
                value={bgmQuery}
                onChange={(e) => setBgmQuery(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </div>

            <div className={styles.bgmList}>
              {data.bgmTracks.map((tr, idx) => {
                const sec = bgmSections.find((s) => s.id === bgmFilter);
                if (sec && !sec.match(tr)) return null;
                const unlocked = gallery.isBgmUnlocked(tr.id, previewAllMode);
                const q = bgmQuery.trim().toLowerCase();
                if (q) {
                  const hay = unlocked ? `${tr.no} ${tr.id} ${tr.title} ${tr.tag || ''}`.toLowerCase() : tr.no.toLowerCase();
                  if (!hay.includes(q)) return null;
                }
                const active = idx === curTrackIdx;
                if (!unlocked) {
                  return (
                    <div key={tr.id} className={`${styles.bgmItem} ${styles.bgmItemLocked}`}>
                      <span className={styles.bgmItemNo}>{tr.no}</span>
                      <div className={styles.bgmItemBody}>
                        <div className={styles.bgmItemTitle}>未解锁曲目 · ？？？</div>
                        <div className={styles.bgmItemSub}>推进剧情听到该配乐后自动解锁</div>
                      </div>
                      <span>🔒</span>
                    </div>
                  );
                }
                return (
                  <div
                    key={tr.id}
                    className={`${styles.bgmItem} ${active ? styles.bgmItemPlaying : ''}`}
                    onClick={() => (active ? togglePlay() : playTrackByIndex(idx))}
                  >
                    <span className={styles.bgmItemNo}>{tr.no}</span>
                    <div className={styles.bgmItemBody}>
                      <div className={styles.bgmItemTitle}>{tr.title}</div>
                      <div className={styles.bgmItemSub}>
                        {tr.tag ? `${tr.tag} · ` : ''}
                        {tr.file}
                      </div>
                    </div>
                    <span>
                      {active && isPlaying ? (
                        <span className={styles.bgmBars}>
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        '▶'
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {activeMode === 'scene' && hasScenes && (
        <div className={styles.panel}>
          <div className={styles.cgCats}>
            <button
              type="button"
              className={`${styles.catBtn} ${activeSceneCatId === 'all_scenes' ? styles.catBtnActive : ''}`}
              onClick={() => {
                playSeClick();
                setActiveSceneCatId('all_scenes');
              }}
            >
              <span>{t('gallery.allScenes') || '全部回想场景'}</span>
              <span className={styles.catCnt}>
                {sceneStats.unlocked}/{sceneStats.total}
              </span>
            </button>
            {sceneCategories.map((cat) => {
              const u = cat.items.filter((item) => gallery.isSceneUnlocked(item, previewAllMode)).length;
              return (
                <button
                  type="button"
                  key={cat.id}
                  className={`${styles.catBtn} ${activeSceneCatId === cat.id ? styles.catBtnActive : ''}`}
                  onClick={() => {
                    playSeClick();
                    setActiveSceneCatId(cat.id);
                  }}
                >
                  <span>{cat.name}</span>
                  <span className={styles.catCnt}>
                    {u}/{cat.items.length}
                  </span>
                </button>
              );
            })}
          </div>

          <div className={styles.gridWrap}>
            <div className={styles.cgGrid}>
              {filteredScenes.map((item: IGallerySceneReplay & { catName?: string }) => {
                const unlocked = gallery.isSceneUnlocked(item, previewAllMode);
                if (!unlocked) {
                  return (
                    <div key={item.id} className={`${styles.cgCard} ${styles.cgCardLocked}`}>
                      <div className={styles.thumbBox}>
                        <div className={styles.lockPlaceholder}>
                          <span className={styles.lockIcon}>🔒</span>
                          <span className={styles.lockText}>{t('gallery.locked') || '未解锁'}</span>
                        </div>
                      </div>
                      <div className={styles.cardFoot}>
                        <span className={styles.cardTitle}>？？？</span>
                        <span className={styles.cardCode}>{item.id.toUpperCase()}</span>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={item.id}
                    className={styles.cgCard}
                    onMouseEnter={playSeEnter}
                    onClick={() => {
                      playSeClick();
                      const audio = audioRef.current;
                      if (audio && !audio.paused) audio.pause();
                      savedTitleStateRef.current = null;
                      gallery.startSceneReplay(item);
                    }}
                  >
                    <div className={styles.thumbBox}>
                      {item.thumb ? (
                        <img
                          className={styles.thumbImg}
                          loading="lazy"
                          decoding="async"
                          src={gallery.bgUrl(item.thumb)}
                          alt={item.title}
                        />
                      ) : (
                        <div className={styles.lockPlaceholder}>
                          <span className={styles.lockIcon}>🎬</span>
                          <span className={styles.lockText}>{t('gallery.playScene') || '点击回放'}</span>
                        </div>
                      )}
                      <span className={styles.diffBadge}>▶ 回放</span>
                    </div>
                    <div className={styles.cardFoot}>
                      <span className={styles.cardTitle}>{item.title}</span>
                      <span className={styles.cardCode}>{item.id.toUpperCase()}</span>
                    </div>
                    {item.subtitle && <div className={styles.sceneCardSub}>{item.subtitle}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      </div>

      {lbOpen && activeLbEntry && (
        <div
          className={`${styles.lightbox} ${lbHudHidden ? styles.lightboxHudHidden : ''}`}
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              const t0 = e.touches[0];
              lbTouchStartRef.current = { x: t0.clientX, y: t0.clientY, time: Date.now() };
            } else {
              lbTouchStartRef.current = null;
            }
          }}
          onTouchEnd={(e) => {
            const start = lbTouchStartRef.current;
            lbTouchStartRef.current = null;
            if (!start || e.changedTouches.length !== 1) return;
            const t0 = e.changedTouches[0];
            const dx = t0.clientX - start.x;
            const dy = t0.clientY - start.y;
            const dt = Date.now() - start.time;
            if (dt < 700) {
              if (!lbRotated && Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                stepLightboxDiff(dx < 0 ? 1 : -1);
                lbSuppressClickUntilRef.current = Date.now() + 400;
              } else if (lbRotated && Math.abs(dy) >= 45 && Math.abs(dy) > Math.abs(dx) * 1.2) {
                stepLightboxDiff(dy < 0 ? 1 : -1);
                lbSuppressClickUntilRef.current = Date.now() + 400;
              }
            }
          }}
          onTouchCancel={() => {
            lbTouchStartRef.current = null;
          }}
          onClick={() => {
            if (Date.now() < lbSuppressClickUntilRef.current) return;
            if (lbHudHidden) {
              setLbHudHidden(false);
              return;
            }
            stepLightboxDiff(1);
          }}
          onWheel={(e) => {
            e.preventDefault();
            stepLightboxDiff(e.deltaY > 0 ? 1 : -1);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            closeLightbox();
          }}
        >
          <img
            className={`${styles.lbImg} ${lbRotated ? styles.lbImgRotated : ''}`}
            src={gallery.bgUrl(activeLbImg)}
            alt={activeLbEntry.group.title}
          />
          <div
            className={`${styles.lbHud} ${isPortraitViewport ? styles.lbHudHasRotate : ''}`}
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
          >
            <button type="button" className={`${styles.lbBtn} ${styles.lbPrevGroupBtn}`} onClick={() => stepLightboxGroup(-1)}>
              ⏮ 上一组
            </button>
            <button
              type="button"
              className={`${styles.lbBtn} ${styles.lbPrevDiffBtn}`}
              style={{ opacity: activeLbEntry.visibleImages.length > 1 ? 1 : 0.4 }}
              onClick={() => stepLightboxDiff(-1)}
            >
              ◀ 上一差分
            </button>
            <span className={styles.lbInfo}>
              <span className={styles.lbInfoTitle}>{activeLbEntry.group.title}</span>
              <span className={styles.lbInfoSep}> · </span>
              <span className={styles.lbInfoCount}>
                差分 {lbDiffIdx + 1} / {activeLbEntry.visibleImages.length}
                {activeLbEntry.visibleImages.length < activeLbEntry.totalCount
                  ? `（总 ${activeLbEntry.totalCount} 张，余 ${activeLbEntry.totalCount - activeLbEntry.visibleImages.length} 张未解锁）`
                  : ''}
              </span>
            </span>
            <button
              type="button"
              className={`${styles.lbBtn} ${styles.lbNextDiffBtn}`}
              style={{ opacity: activeLbEntry.visibleImages.length > 1 ? 1 : 0.4 }}
              onClick={() => stepLightboxDiff(1)}
            >
              下一差分 ▶
            </button>
            <button type="button" className={`${styles.lbBtn} ${styles.lbNextGroupBtn}`} onClick={() => stepLightboxGroup(1)}>
              下一组 ⏭
            </button>
            {isPortraitViewport && (
              <button
                type="button"
                className={`${styles.lbBtn} ${styles.lbRotateBtn} ${lbRotated ? styles.lbBtnActive : ''}`}
                onClick={() => setLbRotated((v) => !v)}
              >
                {lbRotated ? '↺ 还原' : '↻ 横屏'}
              </button>
            )}
            <button type="button" className={`${styles.lbBtn} ${styles.lbHideBtn}`} onClick={() => setLbHudHidden(true)}>
              隐藏栏
            </button>
            <button type="button" className={`${styles.lbBtn} ${styles.lbCloseBtn}`} onClick={closeLightbox}>
              ✕ 关闭
            </button>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
