import styles from './extra.module.scss';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { CloseSmall } from '@icon-park/react';
import { ExtraBgm } from '@/UI/Extra/ExtraBgm';
import { ExtraCg } from './ExtraCg';
import { PluginSlot } from '@/Core/plugin/PluginSlot';
import { WebGAL } from '@/Core/WebGAL';
import useTrans from '@/hooks/useTrans';
import useSoundEffect from '@/hooks/useSoundEffect';

export function Extra() {
  const { playSeClick } = useSoundEffect();
  const showExtra = useSelector((state: RootState) => state.GUI.showExtra);
  const dispatch = useDispatch();

  const t = useTrans('extra.');
  if (!showExtra) {
    return null;
  }
  if (WebGAL.galleryManager.hasGallery() && WebGAL.pluginHost.hasUISlot('extra-gallery')) {
    return <PluginSlot name="extra-gallery" />;
  }
  return (
    <div className={styles.extra}>
      <div className={styles.extra_top}>
        <CloseSmall
          className={styles.extra_top_icon}
          onClick={() => {
            dispatch(setVisibility({ component: 'showExtra', visibility: false }));
            playSeClick();
          }}
          onMouseEnter={playSeClick}
          theme="outline"
          size="4em"
          fill="#fff"
          strokeWidth={3}
        />
        <div className={styles.extra_title}>{t('title')}</div>
      </div>
      <div className={styles.mainContainer}>
        <ExtraCg />
        <ExtraBgm />
      </div>
    </div>
  );
}
