import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export interface WebGALShellOptions {
  readonly title?: string;
  readonly injectBootShell?: boolean;
  readonly copyShellAssets?: boolean;
  readonly shellAssetsDir?: string;
  /** Inject Live2D IIFE runtime scripts (`lib/live2d.min.js`, `lib/live2dcubismcore.min.js`). Defaults to `false`. */
  readonly live2d?: boolean;
}

export const BOOT_SHELL_STYLE = `    <style>
      html,
      body {
        margin: 0;
        background: black;
        width: 100%;
        height: 100%;
        overflow: hidden;
        overscroll-behavior-y: none;
      }

      .html-body__effect-background {
        height: 100vh;
        width: 100vw;
        filter: blur(50px);
        background-position: center;
        background-repeat: no-repeat;
        background-size: cover;
        position: absolute;
        top: 0;
        left: 0;
        background-color: black;
      }

      .html-body__effect-background-overlay {
        height: 100%;
        width: 100%;
        background-position: center;
        background-repeat: no-repeat;
        background-size: cover;
        position: absolute;
        top: 0;
        left: 0;
        background-color: black;
        opacity: 0;
      }

      .html-body__title-enter {
        width: 2560px;
        height: 1440px;
        overflow: hidden;
        position: absolute;
        top: 0;
        z-index: 14;
        opacity: 1;
        transition: opacity 1.5s;
      }

      .title-enter__initial-background {
        height: 100%;
        width: 100%;
        position: absolute;
        background: linear-gradient(135deg, #fdfbfb 0%, #ebedee 100%);
        top: 0;
        opacity: 1;
        transition: opacity 1s;
      }

      .title-enter__white-background {
        width: 100%;
        height: 100%;
        position: absolute;
        top: 0;
        opacity: 0;
        background: linear-gradient(
          165deg,
          rgba(255, 255, 255, 0.25) 0%,
          rgba(255, 255, 255, 1) 50%,
          rgba(255, 255, 255, 0.25) 100%
        );
        transition: opacity 1s;
      }

      .title-enter__container {
        width: 100%;
        position: absolute;
        top: 0;
        height: 100%;
        opacity: 1;
        font-size: 175%;
        transition: opacity 1s;
        z-index: 15;
        font-family: '思源宋体', Georgia, serif;
      }

      .title-enter-container__center-text {
        width: 100%;
        height: 100%;
        display: flex;
        justify-content: center;
        align-items: center;
      }

      .title-enter-container__center-text > div {
        letter-spacing: 0.25em;
        padding: 2em 2em 2em 2em;
        text-shadow: 0 0 30px rgba(0, 0, 0, 0.5);
        transition: text-shadow 1s;
        font-size: 175%;
        animation: title-enter-container__center-text--blink 4s infinite;
      }

      @keyframes title-enter-container__center-text--blink {
        0% {
          text-shadow: 0 0 15px rgba(0, 0, 0, 0.65);
        }
        50% {
          text-shadow: 0 0 15px rgba(255, 255, 255, 0.5);
        }
        100% {
          text-shadow: 0 0 15px rgba(0, 0, 0, 0.65);
        }
      }

      .title-enter-container__link-to-github {
        position: absolute;
        bottom: 1em;
        color: #999;
        font-size: 75%;
        display: flex;
        justify-content: center;
        width: 100%;
        flex-flow: column;
        align-items: center;
      }

      .title-enter-container__link-to-github > div {
        padding: 0 0 0.25em 0;
      }
    </style>`;

export const BOOT_SHELL_DOM = `    <!-- 背景模糊 -->
    <div id="ebg" class="html-body__effect-background">
      <div id="ebgOverlay" class="html-body__effect-background-overlay"></div>
    </div>
    <!-- 落地页 -->
    <div class="html-body__title-enter">
      <div class="title-enter__initial-background"></div>
      <div class="title-enter__white-background"></div>
      <div class="title-enter__container">
        <div class="title-enter-container__center-text">
          <div>PRESS THE SCREEN TO START</div>
        </div>
        <div class="title-enter-container__link-to-github">
          <div>Powered by <a> WebGAL </a> Framework</div>
        </div>
      </div>
    </div>
    <!-- 紧急回避页挂载点 -->
    <div id="html-body__panic-overlay"></div>`;

export const BOOT_SHELL_SCRIPTS = `    <script>
      (() => {
        const userAgent = navigator.userAgent || '';
        const platform = navigator.userAgentData?.platform || navigator.platform || '';
        const maxTouchPoints = navigator.maxTouchPoints || 0;
        const isIOSPhone = /iPhone|iPod/i.test(userAgent);
        const isIPad = /iPad/i.test(userAgent) || (/Mac/i.test(platform) && maxTouchPoints > 1);
        const isAndroid = /Android/i.test(userAgent);
        const isMobile =
          isIOSPhone ||
          isIPad ||
          isAndroid ||
          /Mobile|Tablet|HarmonyOS|OpenHarmony|Windows Phone|BlackBerry|webOS|Silk/i.test(userAgent) ||
          Boolean(navigator.userAgentData?.mobile);

        window.__WEBGAL_DEVICE_INFO__ = {
          isIOS: isIOSPhone || isIPad,
          isIOSPhone,
          isIPad,
          isAndroid,
          isMobile,
        };
      })();
    </script>
    <!-- 在窗口大小改变时进行强制缩放 -->
    <script>
      (() => {
        const deviceInfo = window.__WEBGAL_DEVICE_INFO__ ?? { isIOS: false };
        const isIOS = deviceInfo.isIOS;
        const layoutConfig = isIOS
          ? {
              bottomInset: 15,
              resizeDelay: 500,
              viewport:
                'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
              hideEffectBackground: true,
            }
          : {
              bottomInset: 0,
              resizeDelay: 0,
              viewport:
                'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
              hideEffectBackground: false,
            };
        const root = document.querySelector('#root');
        const titleEnter = document.querySelector('.html-body__title-enter');
        const effectBackground = document.querySelector('.html-body__effect-background');
        let viewportMeta = document.querySelector('meta[name="viewport"]');
        const safeAreaProbe = document.createElement('div');
        safeAreaProbe.style.cssText =
          'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);';
        document.body.appendChild(safeAreaProbe);

        const ensureViewportMeta = () => {
          if (!viewportMeta) {
            viewportMeta = document.createElement('meta');
            viewportMeta.name = 'viewport';
            document.head.appendChild(viewportMeta);
          }
          return viewportMeta;
        };

        const resize = () => {
          const targetHeight = 1440;
          const targetWidth = 2560;
          const h = window.innerHeight;
          const w = window.innerWidth;
          const layoutHeight = Math.max(h - layoutConfig.bottomInset, 1);
          const zoomH = layoutHeight / targetHeight;
          const zoomW = w / targetWidth;
          const zoomH2 = w / targetHeight;
          const zoomW2 = layoutHeight / targetWidth;
          let mh = (targetHeight - layoutHeight) / 2;
          let mw = (targetWidth - w) / 2;
          let mh2os = targetWidth / 2 - w / 2;
          let mw2os = targetHeight / 2 - layoutHeight / 2;
          let transform = '';
          let effectBackgroundTransform = '';
          if (w > h) {
            if (effectBackground) {
              effectBackground.style.height = '100vh';
              effectBackground.style.width = '100vw';
              effectBackgroundTransform = '';
            }
            mw = -mw;
            mh = -mh;
            if (w * (9 / 16) >= h) {
              transform = 'translate(' + mw + 'px, ' + mh + 'px) scale(' + zoomH + ', ' + zoomH + ') ';
            }
            if (w * (9 / 16) < h) {
              transform = 'translate(' + mw + 'px, ' + mh + 'px) scale(' + zoomW + ', ' + zoomW + ') ';
            }
          } else {
            if (effectBackground) {
              effectBackground.style.height = targetHeight + 'px ';
              effectBackground.style.width = targetWidth + 'px ';
            }
            mw2os = -mw2os;
            if (h * (9 / 16) >= w) {
              effectBackgroundTransform =
                'rotate(90deg) translate(' + mw2os + 'px, ' + mh2os + 'px) scale(' + zoomH2 * 1.75 + ', ' + zoomH2 * 1.75 + ') ';
              transform = 'rotate(90deg) translate(' + mw2os + 'px, ' + mh2os + 'px) scale(' + zoomH2 + ',' + zoomH2 + ') ';
            }
            if (h * (9 / 16) < w) {
              effectBackgroundTransform =
                'rotate(90deg)  translate(' + mw2os + 'px, ' + mh2os + 'px) scale(' + zoomW2 * 1.75 + ', ' + zoomW2 * 1.75 + ') ';
              transform = 'rotate(90deg) translate(' + mw2os + 'px, ' + mh2os + 'px) scale(' + zoomW2 + ',' + zoomW2 + ') ';
            }
            if (isIOS) {
              const zoomWi = w / targetWidth;
              if (effectBackground) {
                effectBackground.style.height = '100vh';
                effectBackground.style.width = '100vw';
                effectBackgroundTransform = '';
              }
              transform = 'translate(' + -mw + 'px, ' + -mh + 'px) scale(' + zoomWi + ',' + zoomWi + ') ';
            }
          }
          const stageCfg = window.__WEBGAL_STAGE_CONFIG__ || {
            stageWidth: targetWidth,
            stageHeight: targetHeight,
            pillarbox: 'blur',
            portraitLayout: 'auto',
          };
          const stageW = Number(stageCfg.stageWidth) > 0 ? Number(stageCfg.stageWidth) : targetWidth;
          const stageH = Number(stageCfg.stageHeight) > 0 ? Number(stageCfg.stageHeight) : targetHeight;
          const stageAspect = stageW / stageH;
          const portraitEnabled = stageCfg.portraitLayout !== 'off';
          const isGameplay = document.body.classList.contains('wg-gameplay');
          const isPortraitViewport = portraitEnabled && layoutHeight / Math.max(w, 1) >= 1.4;
          const rootElStyle = document.documentElement.style;
          const legacyScale =
            w > h
              ? w * (9 / 16) >= h
                ? zoomH
                : zoomW
              : isIOS
                ? w / targetWidth
                : h * (9 / 16) >= w
                  ? zoomH2
                  : zoomW2;

          let viewportInfo;
          if (isPortraitViewport) {
            const safeStyle = getComputedStyle(safeAreaProbe);
            const safeTopCss = parseFloat(safeStyle.paddingTop) || 0;
            const safeBottomCss = parseFloat(safeStyle.paddingBottom) || 0;
            const L = 1440;
            const s = w / L;
            const Hlog = layoutHeight / s;
            const padTop = Math.max(40, Math.round(safeTopCss / s) + 20);
            const padBottom = Math.max(40, Math.round(safeBottomCss / s) + 20);
            const panelH = 240;
            const minDialogueH = 520;
            const availStageH = Math.max(360, Hlog - padTop - padBottom - panelH - minDialogueH);
            const idealStageH = Math.round(L / stageAspect);
            let dispStageW = L;
            let dispStageH = idealStageH;
            let dispStageLeft = 0;
            if (idealStageH > availStageH) {
              dispStageH = Math.round(availStageH);
              dispStageW = Math.min(L, Math.round(dispStageH * stageAspect));
              dispStageLeft = Math.round((L - dispStageW) / 2);
            }
            if (root) {
              root.style.width = L + 'px';
              root.style.height = Hlog + 'px';
              root.style.transformOrigin = '0 0';
              root.style.transform = 'scale(' + s + ')';
            }
            if (titleEnter) {
              titleEnter.style.width = L + 'px';
              titleEnter.style.height = Hlog + 'px';
              titleEnter.style.transformOrigin = '0 0';
              titleEnter.style.transform = 'scale(' + s + ')';
            }
            document.body.classList.add('wg-portrait');
            document.body.classList.remove('wg-narrow-landscape');
            rootElStyle.setProperty('--wg-root-scale', String(s));
            rootElStyle.setProperty('--wg-root-w', L + 'px');
            rootElStyle.setProperty('--wg-root-h', Hlog + 'px');
            rootElStyle.setProperty('--wg-pad-top', padTop + 'px');
            rootElStyle.setProperty('--wg-pad-bottom', padBottom + 'px');
            rootElStyle.setProperty('--wg-panel-h', panelH + 'px');
            rootElStyle.setProperty('--wg-stage-w', dispStageW + 'px');
            rootElStyle.setProperty('--wg-stage-h', dispStageH + 'px');
            rootElStyle.setProperty('--wg-stage-left', dispStageLeft + 'px');
            rootElStyle.setProperty('--wg-stage-top', 'var(--wg-pad-top)');
            rootElStyle.setProperty('--wg-portrait-panel-top-css', (padBottom + panelH) * s + 'px');
            if (effectBackground) {
              effectBackground.style.height = '100vh';
              effectBackground.style.width = '100vw';
              effectBackground.style.transform = '';
            }
            viewportInfo = {
              mode: 'portrait',
              stageDisplayCssW: dispStageW * s,
              stageDisplayCssH: dispStageH * s,
              scale: s,
            };
          } else if (isGameplay) {
            if (titleEnter) {
              titleEnter.style.width = '';
              titleEnter.style.height = '';
              titleEnter.style.transformOrigin = '';
              titleEnter.style.transform = transform;
            }
            document.body.classList.remove('wg-portrait');
            if (!portraitEnabled && w < h) {
              if (root) {
                root.style.width = '';
                root.style.height = '';
                root.style.transformOrigin = '';
                root.style.transform = transform;
              }
              const dispScale = Math.min(targetWidth / stageW, targetHeight / stageH);
              const dispStageW = Math.round(stageW * dispScale);
              const dispStageH = Math.round(stageH * dispScale);
              const dispStageLeft = Math.round((targetWidth - dispStageW) / 2);
              const dispStageTop = Math.round((targetHeight - dispStageH) / 2);
              document.body.classList.remove('wg-narrow-landscape');
              rootElStyle.setProperty('--wg-root-scale', String(legacyScale));
              rootElStyle.setProperty('--wg-root-w', targetWidth + 'px');
              rootElStyle.setProperty('--wg-root-h', targetHeight + 'px');
              rootElStyle.setProperty('--wg-stage-w', dispStageW + 'px');
              rootElStyle.setProperty('--wg-stage-h', dispStageH + 'px');
              rootElStyle.setProperty('--wg-stage-left', dispStageLeft + 'px');
              rootElStyle.setProperty('--wg-stage-top', dispStageTop + 'px');
              if (effectBackground) {
                effectBackground.style.transform = effectBackgroundTransform;
              }
              viewportInfo = {
                mode: 'landscape',
                stageDisplayCssW: dispStageW * legacyScale,
                stageDisplayCssH: dispStageH * legacyScale,
                scale: legacyScale,
              };
            } else {
              const H_ref = 1440;
              const W_game = Math.round(H_ref * stageAspect);
              const W_dev = Math.round(H_ref * (w / Math.max(layoutHeight, 1)));
              const W_root = Math.max(Math.max(1440, W_game), Math.min(Math.max(2560, W_game), W_dev));
              const dispScale = Math.min(W_root / stageW, H_ref / stageH);
              const dispStageW = Math.round(stageW * dispScale);
              const dispStageH = Math.round(stageH * dispScale);
              const dispStageLeft = Math.round((W_root - dispStageW) / 2);
              const dispStageTop = Math.round((H_ref - dispStageH) / 2);
              const s = Math.min(w / W_root, layoutHeight / H_ref);
              const tx = (w - W_root * s) / 2;
              const ty = (layoutHeight - H_ref * s) / 2;
              if (root) {
                root.style.width = W_root + 'px';
                root.style.height = H_ref + 'px';
                root.style.transformOrigin = '0 0';
                root.style.transform = 'translate(' + tx + 'px, ' + ty + 'px) scale(' + s + ')';
              }
              document.body.classList.toggle('wg-narrow-landscape', W_root < 2200);
              rootElStyle.setProperty('--wg-root-scale', String(s));
              rootElStyle.setProperty('--wg-root-w', W_root + 'px');
              rootElStyle.setProperty('--wg-root-h', H_ref + 'px');
              rootElStyle.setProperty('--wg-stage-w', dispStageW + 'px');
              rootElStyle.setProperty('--wg-stage-h', dispStageH + 'px');
              rootElStyle.setProperty('--wg-stage-left', dispStageLeft + 'px');
              rootElStyle.setProperty('--wg-stage-top', dispStageTop + 'px');
              if (effectBackground) {
                effectBackground.style.height = '100vh';
                effectBackground.style.width = '100vw';
                effectBackground.style.transform = '';
              }
              viewportInfo = {
                mode: 'landscape',
                stageDisplayCssW: dispStageW * s,
                stageDisplayCssH: dispStageH * s,
                scale: s,
              };
            }
          } else {
            if (titleEnter) {
              titleEnter.style.width = '';
              titleEnter.style.height = '';
              titleEnter.style.transformOrigin = '';
              titleEnter.style.transform = transform;
            }
            if (root) {
              root.style.width = '';
              root.style.height = '';
              root.style.transformOrigin = '';
              root.style.transform = transform;
            }
            document.body.classList.remove('wg-portrait');
            document.body.classList.remove('wg-narrow-landscape');
            rootElStyle.setProperty('--wg-root-scale', String(legacyScale));
            rootElStyle.setProperty('--wg-root-w', targetWidth + 'px');
            rootElStyle.setProperty('--wg-root-h', targetHeight + 'px');
            rootElStyle.setProperty('--wg-stage-w', targetWidth + 'px');
            rootElStyle.setProperty('--wg-stage-h', targetHeight + 'px');
            rootElStyle.setProperty('--wg-stage-left', '0px');
            rootElStyle.setProperty('--wg-stage-top', '0px');
            if (effectBackground) {
              effectBackground.style.transform = effectBackgroundTransform;
            }
            viewportInfo = {
              mode: 'menu',
              stageDisplayCssW: targetWidth * legacyScale,
              stageDisplayCssH: targetHeight * legacyScale,
              scale: legacyScale,
            };
          }
          window.__WEBGAL_VIEWPORT__ = viewportInfo;
          window.dispatchEvent(new CustomEvent('webgal-viewport-change', { detail: viewportInfo }));
        };
        let iosResizeTimer = null;
        const scheduleResize = () => {
          if (layoutConfig.resizeDelay > 0) {
            if (iosResizeTimer) {
              window.clearTimeout(iosResizeTimer);
            }
            iosResizeTimer = window.setTimeout(() => {
              resize();
              iosResizeTimer = null;
            }, layoutConfig.resizeDelay);
            return;
          }
          resize();
        };
        if (isIOS) {
          const styleTag = document.createElement('style');
          styleTag.textContent = '* { font-synthesis: none !important; }';
          if (layoutConfig.hideEffectBackground) {
            styleTag.textContent += '#ebg, #ebgOverlay { display: none !important; }';
          }
          document.head.appendChild(styleTag);
        }
        ensureViewportMeta().content = layoutConfig.viewport;
        scheduleResize();
        window.onload = scheduleResize;
        window.onresize = scheduleResize;
        document.addEventListener('webgal-layout-change', resize);
        document.onkeydown = (e) => {
          if (e && e.key === 'F11') {
            setTimeout(() => {
              scheduleResize();
            }, 100);
          }
        };
      })();
    </script>
    <!-- 注册 Service Worker -->
    <script>
      (() => {
        const isIOS = window.__WEBGAL_DEVICE_INFO__?.isIOS ?? false;
        const localHostnames = ['localhost', '127.0.0.1', '::1', 'appassets.androidplatform.net'];
        const isLocalPreview = localHostnames.includes(window.location.hostname) || window.location.protocol === 'file:';
        const isElectron = Boolean(window.electronFuncs) || /Electron/i.test(navigator.userAgent || '');
        const shouldBypassServiceWorker = isIOS || isLocalPreview || isElectron;
        const webgalServiceWorkerUrl = new URL('./webgal-serviceworker.js', window.location.href).href;
        const bypassReloadKey = 'webgal-sw-bypass-reloaded';
        const isWebGALRegistration = (registration) => {
          const workers = [registration.active, registration.installing, registration.waiting];
          return workers.some((worker) => worker?.scriptURL === webgalServiceWorkerUrl);
        };
        const markBypassReload = () => {
          try {
            if (sessionStorage.getItem(bypassReloadKey) === 'true') {
              return false;
            }
            sessionStorage.setItem(bypassReloadKey, 'true');
            return true;
          } catch {
            return false;
          }
        };
        const clearBypassReloadMark = () => {
          try {
            sessionStorage.removeItem(bypassReloadKey);
          } catch {}
        };
        const clearWebGALServiceWorker = async () => {
          try {
            const registrations = await navigator.serviceWorker.getRegistrations();
            const webgalRegistrations = registrations.filter(isWebGALRegistration);
            const hasWebGALController = navigator.serviceWorker.controller?.scriptURL === webgalServiceWorkerUrl;
            await Promise.all(webgalRegistrations.map((registration) => registration.unregister()));
            if ('caches' in window) {
              const cacheKeys = await caches.keys();
              await Promise.all(cacheKeys.filter((key) => key.startsWith('webgal-')).map((key) => caches.delete(key)));
            }
            if ((webgalRegistrations.length > 0 || hasWebGALController) && navigator.serviceWorker.controller && markBypassReload()) {
              window.location.reload();
            }
          } catch (error) {
            console.warn('Failed to clear WebGAL Service Worker cache', error);
          }
        };
        if (!('serviceWorker' in navigator)) {
          return;
        }
        if (shouldBypassServiceWorker) {
          clearWebGALServiceWorker();
          return;
        }
        if (!window.isSecureContext) {
          return;
        }
        clearBypassReloadMark();
        navigator.serviceWorker
          .register('./webgal-serviceworker.js')
          .then((reg) => {
            console.log('Registration succeeded. Scope is ' + reg.scope);
          })
          .catch((error) => {
            console.log('Registration failed with ' + error);
          });
      })();
    </script>
    <!-- 首屏加载 -->
    <script>
      (() => {
        const isIOS = window.__WEBGAL_DEVICE_INFO__?.isIOS ?? false;
        const enterConfig = isIOS
          ? { skipAnimation: true, hideDelay: 0 }
          : { skipAnimation: false, hideDelay: 2000 };
        let enterPromiseResolve;
        const enterPromise = new Promise((res) => {
          enterPromiseResolve = res;
        });
        const renderPromise = new Promise((res) => {
          window.renderPromiseResolve = () => {
            res();
            delete window.renderPromiseResolve;
          };
        });
        Promise.all([enterPromise, renderPromise]).then(() => {
          const event = new MouseEvent('click', {
            view: window,
            bubbles: true,
            cancelable: true,
          });
          const target = document.querySelector('.title__enter-game-target');
          if (target) {
            target.dispatchEvent(event);
          }
        });
        const enter = () => {
          const titleEnter = document.querySelector('.html-body__title-enter');
          if (enterConfig.skipAnimation) {
            if (titleEnter) {
              titleEnter.style.pointerEvents = 'none';
              titleEnter.style.transition = 'none';
              titleEnter.style.opacity = '0';
              titleEnter.style.display = 'none';
            }
            enterPromiseResolve();
            return;
          }
          const initialBackground = document.querySelector('.title-enter__initial-background');
          if (initialBackground) {
            initialBackground.style.opacity = '0';
          }
          const container = document.querySelector('.title-enter__container');
          if (container) {
            container.style.opacity = '0';
          }
          const whiteBackground = document.querySelector('.title-enter__white-background');
          setTimeout(() => {
            if (whiteBackground) {
              whiteBackground.style.opacity = '1';
            }
          }, 50);
          setTimeout(() => {
            if (titleEnter) titleEnter.style.opacity = '0';
          }, 500);
          if (!isIOS && titleEnter) {
            titleEnter.style.pointerEvents = 'none';
            titleEnter.style.background = 'linear-gradient( #a1c4fd 0%, #c2e9fb 100%)';
          }
          setTimeout(() => {
            if (titleEnter) {
              titleEnter.style.display = 'none';
            }
          }, enterConfig.hideDelay);
          enterPromiseResolve();
        };
        const titleEnter = document.querySelector('.html-body__title-enter');
        if (titleEnter) {
          titleEnter.onclick = enter;
        }
        const linkToGithub = document.querySelector('.title-enter-container__link-to-github');
        const aTag = linkToGithub?.querySelector('a');
        if (aTag) {
          aTag.href = 'https://github.com/OpenWebGAL/WebGAL';
          aTag.onclick = (event) => event.stopPropagation();
        }
      })();
    </script>`;

export const BOOT_SHELL_LIVE2D_SCRIPT = `    <!-- 加载IIFE插件 -->
    <script>
      (() => {
        const loadScript = (url, type) => {
          return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            if (type) script.type = type;
            script.onload = () => resolve('Loaded: ' + url);
            script.onerror = () => reject(new Error('Failed to load: ' + url));
            document.head.appendChild(script);
          });
        };
        const loadIifePlugin = async (pluginPath) => {
          try {
            const info = await loadScript(pluginPath);
            console.log(info);
            return true;
          } catch (error) {
            console.warn(error);
            return false;
          }
        };
        const live2d2Promise = loadIifePlugin('lib/live2d.min.js');
        const live2d4Promise = loadIifePlugin('lib/live2dcubismcore.min.js');
        window.live2dPromise = Promise.all([live2d2Promise, live2d4Promise]);
      })();
    </script>`;

export const SHELL_FILES = ['manifest.json', 'webgal-engine.json', 'webgal-serviceworker.js'] as const;
export const SHELL_DIRS = ['icons'] as const;

export function injectBootShellHtml(html: string, opts: WebGALShellOptions = {}): string {
  let out = html;

  if (opts.title) {
    if (/<title>[\s\S]*?<\/title>/i.test(out)) {
      out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${opts.title}</title>`);
    } else if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `    <title>${opts.title}</title>\n  </head>`);
    }
  }

  // Idempotency guard: do not double-inject if the template already includes the boot shell
  if (out.includes('html-body__title-enter')) {
    return out;
  }

  const headInjections: string[] = [];
  if (!/rel=["']icon["']/i.test(out)) {
    headInjections.push('    <link rel="icon" type="image/x-icon" href="./icons/favicon.ico" />');
  }
  if (!/rel=["']apple-touch-icon["']/i.test(out)) {
    headInjections.push('    <link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />');
  }
  if (!/rel=["']manifest["']/i.test(out)) {
    headInjections.push('    <link rel="manifest" href="./manifest.json" />');
  }
  headInjections.push(BOOT_SHELL_STYLE);

  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${headInjections.join('\n')}\n  </head>`);
  }

  if (/<div\s+id=["']root["']/i.test(out)) {
    out = out.replace(/(<div\s+id=["']root["'])/i, `${BOOT_SHELL_DOM}\n    $1`);
  } else if (/<body[^>]*>/i.test(out)) {
    out = out.replace(/(<body[^>]*>)/i, `$1\n${BOOT_SHELL_DOM}`);
  }

  const scriptsToInject =
    opts.live2d === true ? `${BOOT_SHELL_SCRIPTS}\n${BOOT_SHELL_LIVE2D_SCRIPT}` : BOOT_SHELL_SCRIPTS;

  if (/<div\s+id=["']root["'][^>]*>\s*<\/div>/i.test(out)) {
    out = out.replace(/(<div\s+id=["']root["'][^>]*>\s*<\/div>)/i, `$1\n${scriptsToInject}`);
  } else if (/<script\s+type=["']module["']/i.test(out)) {
    out = out.replace(/(<script\s+type=["']module["'])/i, `${scriptsToInject}\n    $1`);
  } else if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${scriptsToInject}\n  </body>`);
  }

  return out;
}

export function resolveShellAssetsDir(root: string, explicitDir?: string): string | null {
  if (explicitDir) {
    const resolved = path.resolve(root, explicitDir);
    return fs.existsSync(resolved) ? resolved : null;
  }
  try {
    const req = createRequire(path.join(root, 'package.json'));
    const pkgPath = req.resolve('webgal-engine/package.json');
    const candidate = path.join(path.dirname(pkgPath), 'public');
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function copyDirSkippingOverrides(srcDir: string, dstDir: string, overrideDir: string | null): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    const overridePath = overrideDir ? path.join(overrideDir, entry.name) : null;
    if (entry.isDirectory()) {
      copyDirSkippingOverrides(srcPath, dstPath, overridePath);
    } else if (entry.isFile()) {
      if (overridePath && fs.existsSync(overridePath)) {
        continue;
      }
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

export function copyShellAssets(shellDir: string, outDir: string, publicDir: string | false): void {
  if (!fs.existsSync(shellDir)) return;
  fs.mkdirSync(outDir, { recursive: true });

  for (const dname of SHELL_DIRS) {
    const src = path.join(shellDir, dname);
    const dst = path.join(outDir, dname);
    const override = publicDir ? path.join(publicDir, dname) : null;
    copyDirSkippingOverrides(src, dst, override);
  }

  for (const fname of SHELL_FILES) {
    const src = path.join(shellDir, fname);
    if (!fs.existsSync(src)) continue;
    if (publicDir && fs.existsSync(path.join(publicDir, fname))) {
      continue;
    }
    fs.copyFileSync(src, path.join(outDir, fname));
  }
}
