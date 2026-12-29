import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { changeScene } from '@/Core/controller/scene/changeScene';
import { jmp } from '@/Core/gameScripts/label/jmp';
import ReactDOM from 'react-dom';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import styles from './choose.module.scss';
import { webgalStore } from '@/store/store';
import { useSEByWebgalStore } from '@/hooks/useSoundEffect';
import { WebGAL } from '@/Core/WebGAL';
import { whenChecker } from '@/Core/controller/gamePlay/scriptExecutor';
import useEscape from '@/hooks/useEscape';
import useApplyStyle from '@/hooks/useApplyStyle';
import { Provider } from 'react-redux';
import { useFontFamily } from '@/hooks/useFontFamily';
import { getNumberArgByKey } from '@/Core/util/getSentenceArg';

export interface IResolvedChooseOption {
  readonly text: string;
  readonly lockedText?: string;
  readonly jump: string;
  readonly jumpToScene: boolean;
  readonly visible: boolean;
  readonly enabled: boolean;
}

class ChooseOption {
  /**
   * 格式：
   * (showConditionVar>1)[enableConditionVar>2]->text:jump
   */
  public static parse(script: string): ChooseOption {
    const parts = script.split('->');
    const conditonPart = parts.length > 1 ? parts[0] : null;
    const mainPart = parts.length > 1 ? parts[1] : parts[0];
    const mainPartNodes = mainPart.split(/(?<!\\):/g);
    const option = new ChooseOption(mainPartNodes[0], mainPartNodes[1]);
    if (conditonPart !== null) {
      const showConditionPart = conditonPart.match(/\((.*)\)/);
      if (showConditionPart) {
        option.showCondition = showConditionPart[1];
      }
      const enableConditionPart = conditonPart.match(/\[(.*)\]/);
      if (enableConditionPart) {
        option.enableCondition = enableConditionPart[1];
      }
    }
    return option;
  }
  public text: string;
  public lockedText?: string;
  public jump: string;
  public jumpToScene: boolean;
  public showCondition?: string;
  public enableCondition?: string;
  public preEvaluatedVisible?: boolean;
  public preEvaluatedEnabled?: boolean;

  public constructor(text: string, jump: string) {
    this.text = useEscape(text);
    this.jump = jump;
    this.jumpToScene = jump.match(/(?<!\\)\./) !== null;
  }
}

function mountChoosePerform(chooseOptions: ChooseOption[]): IPerform {
  return {
    performName: 'choose',
    duration: 1000 * 60 * 60 * 24,
    isHoldOn: false,
    startFunction: () => {
      // eslint-disable-next-line react/no-deprecated
      ReactDOM.render(
        <Provider store={webgalStore}>
          <Choose chooseOptions={chooseOptions} />
        </Provider>,
        document.getElementById('chooseContainer'),
      );
    },
    stopFunction: () => {
      // eslint-disable-next-line react/no-deprecated
      ReactDOM.render(<div />, document.getElementById('chooseContainer'));
    },
    blockingNext: () => true,
    blockingAuto: () => true,
    blockingStateCalculation: () => true,
  };
}

/**
 * Compiled IR / external text table entry point for `choose`.
 */
export const chooseFromCompiledOptions = (
  options: readonly IResolvedChooseOption[],
  defaultChoose: number | null,
): IPerform => {
  const chooseOptions = options.map((o) => {
    const opt = new ChooseOption(o.text, o.jump);
    opt.jumpToScene = o.jumpToScene;
    opt.lockedText = o.lockedText;
    opt.preEvaluatedVisible = o.visible;
    opt.preEvaluatedEnabled = o.enabled;
    return opt;
  });

  if (WebGAL.gameplay.isFastPreview && defaultChoose !== null) {
    const idx = Math.floor(defaultChoose) - 1;
    const target = idx >= 0 ? chooseOptions[idx] : undefined;
    if (target && target.preEvaluatedVisible !== false && target.preEvaluatedEnabled !== false) {
      selectChooseOption(target, false);
      return createNonePerform({ blockingAuto: false });
    }
  }

  return mountChoosePerform(chooseOptions);
};

/**
 * 显示选择枝
 * @param sentence
 */
export const choose = (sentence: ISentence): IPerform => {
  const chooseOptionScripts = sentence.content.split(/(?<!\\)\|/);
  const chooseOptions = chooseOptionScripts.map((e) => ChooseOption.parse(e.trim()));
  const defaultChoose = getNumberArgByKey(sentence, 'defaultChoose');
  const defaultPreviewChoice = getDefaultPreviewChoice(chooseOptions, defaultChoose);

  if (defaultPreviewChoice) {
    selectChooseOption(defaultPreviewChoice, false);
    if (!defaultPreviewChoice.jumpToScene) {
      // The default preview choice is resolved during script calculation.
      // Let scriptExecutor continue from the target label in this same forward.
      sentence.args.push({ key: 'next', value: true });
    }
    return createNonePerform({ blockingAuto: false });
  }

  return mountChoosePerform(chooseOptions);
};

function getDefaultPreviewChoice(chooseOptions: ChooseOption[], defaultChoose: number | null): ChooseOption | null {
  // Only realtime preview may consume defaultChoose automatically; ordinary fast-forward must still wait.
  if (!WebGAL.gameplay.isFastPreview || defaultChoose === null) {
    return null;
  }
  const chooseIndex = Math.floor(defaultChoose) - 1;
  if (chooseIndex < 0) {
    return null;
  }
  const defaultOption = chooseOptions[chooseIndex];
  if (!defaultOption || !whenChecker(defaultOption.showCondition) || !whenChecker(defaultOption.enableCondition)) {
    return null;
  }
  return defaultOption;
}

function selectChooseOption(option: ChooseOption, autoNext = true) {
  if (option.jumpToScene) {
    changeScene(option.jump, option.text);
  } else {
    jmp(option.jump, autoNext);
  }
}

function Choose(props: { chooseOptions: ChooseOption[] }) {
  const font = useFontFamily();
  const { playSeEnter, playSeClick } = useSEByWebgalStore();
  const applyStyle = useApplyStyle('choose');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [showScrollHint, setShowScrollHint] = useState(false);

  const syncScrollState = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const overflow = el.scrollHeight - el.clientHeight > 4;
    const rest = el.scrollHeight - el.clientHeight - el.scrollTop;
    setIsOverflowing(overflow);
    setShowScrollHint(overflow && rest > 8);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    syncScrollState();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScrollState) : null;
    ro?.observe(el);
    window.addEventListener('resize', syncScrollState);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncScrollState);
    };
  }, [syncScrollState, props.chooseOptions]);

  // 运行时计算JSX.Element[]
  const runtimeBuildList = (chooseListFull: ChooseOption[]) => {
    return chooseListFull
      .filter((e) => (e.preEvaluatedVisible !== undefined ? e.preEvaluatedVisible : whenChecker(e.showCondition)))
      .map((e, i) => {
        const isLockedPrefix = e.text.trim().startsWith('🔒');
        const enable =
          e.preEvaluatedEnabled !== undefined
            ? !isLockedPrefix && e.preEvaluatedEnabled
            : !isLockedPrefix && whenChecker(e.enableCondition);
        const displayText = !enable && e.lockedText ? e.lockedText : e.text;
        const className = enable
          ? applyStyle('Choose_item', styles.Choose_item)
          : applyStyle('Choose_item_disabled', styles.Choose_item_disabled);
        const onClick = enable
          ? () => {
              playSeClick();
              WebGAL.gameplay.performController.unmountPerform('choose');
              selectChooseOption(e);
            }
          : () => {};
        return (
          <div className={applyStyle('Choose_item_outer', styles.Choose_item_outer)} key={e.jump + i}>
            <div className={className} style={{ fontFamily: font }} onClick={onClick} onMouseEnter={playSeEnter}>
              {displayText}
            </div>
          </div>
        );
      });
  };

  return (
    <>
      <div
        ref={containerRef}
        onScroll={syncScrollState}
        className={`${applyStyle('Choose_Main', styles.Choose_Main)} ${isOverflowing ? styles.Choose_Main_overflow : ''}`}
      >
        {runtimeBuildList(props.chooseOptions)}
      </div>
      {showScrollHint && <div className={styles.Choose_scroll_hint}>▼ 滚动查看更多</div>}
    </>
  );
}
