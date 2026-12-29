import useLanguage from '@/hooks/useLanguage';
import { useEffect, useState } from 'react';
import s from './translation.module.scss';
import languages, { language, resolveStartupLanguageDecision } from '@/config/language';
import { useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { WebGAL } from '@/Core/WebGAL';

export default function Translation() {
  const setLanguage = useLanguage();

  const [isShowSelectLanguage, setIsShowSelectLanguage] = useState(false);
  const [selectableLangKeys, setSelectableLangKeys] = useState<string[]>(() => Object.keys(languages));
  const [isConfigLoaded, setIsConfigLoaded] = useState(() => Object.keys(WebGAL.gameConfig ?? {}).length > 0);
  const globalVar = useSelector((state: RootState) => state.userData.globalGameVar);
  const defaultLang = String(globalVar['Default_Language'] ?? '').trim();

  const setLang = (langId: language, syncStorage = true) => {
    setIsShowSelectLanguage(false);
    setLanguage(langId, syncStorage);
  };

  useEffect(() => {
    const onGameInfoLoaded = () => setIsConfigLoaded(true);
    WebGAL.events.gameInfoLoaded.on(onGameInfoLoaded);
    // 配置加载失败时兜底，避免一直停留在空白启动画面
    const fallbackTimer = window.setTimeout(() => setIsConfigLoaded(true), 2000);
    return () => {
      WebGAL.events.gameInfoLoaded.off(onGameInfoLoaded);
      window.clearTimeout(fallbackTimer);
    };
  }, []);

  useEffect(() => {
    const storedLang = window?.localStorage.getItem('lang');
    // 等待游戏配置加载完成再决定是否显示语言选择，避免配置了默认语言时闪一下选择界面
    if ((!storedLang || storedLang.trim() === '') && !isConfigLoaded) return;
    const decision = resolveStartupLanguageDecision({
      storedLang,
      defaultLanguageConfig: defaultLang,
      availableTextLocales: WebGAL.textTableManager.getAvailableLocales(),
    });
    if (decision.action === 'apply') {
      setLang(decision.lang, decision.syncStorage);
    } else {
      setSelectableLangKeys(decision.languageKeys);
      setIsShowSelectLanguage(true);
    }
  }, [defaultLang, isConfigLoaded]);

  return (
    <>
      {isShowSelectLanguage && (
        <div className={s.trans}>
          <div className={s.langWrapper}>
            <div className={s.lang}>LANGUAGE SELECT</div>
            <div className={s.langSelect}>
              {selectableLangKeys.map((key) => (
                <div
                  key={key}
                  className={s.langSelectButton}
                  onClick={() => setLang(language[key as unknown as language] as unknown as language)}
                >
                  {languages[key]}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
