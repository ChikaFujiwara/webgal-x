import { useEffect } from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { initializeScript } from '@/Core/initializeScript';
import Translation from '@/UI/Translation/Translation';
import { Stage } from '@/Stage/Stage';
import { BottomControlPanel } from '@/UI/BottomControlPanel/BottomControlPanel';
import { BottomControlPanelFilm } from '@/UI/BottomControlPanel/BottomControlPanelFilm';
import { Backlog } from '@/UI/Backlog/Backlog';
import Title from '@/UI/Title/Title';
import Logo from '@/UI/Logo/Logo';
import { Extra } from '@/UI/Extra/Extra';
import Menu from '@/UI/Menu/Menu';
import GlobalDialog from '@/UI/GlobalDialog/GlobalDialog';
import PanicOverlay from '@/UI/PanicOverlay/PanicOverlay';
import DevPanel from '@/UI/DevPanel/DevPanel';
import { PluginSlot } from '@/Core/plugin/PluginSlot';
import { WebGAL } from '@/Core/WebGAL';

export default function App() {
  const GUIState = useSelector((state: RootState) => state.GUI);
  const gameplay =
    !GUIState.showTitle &&
    !GUIState.showMenuPanel &&
    !(GUIState.showExtra && !WebGAL.galleryManager.hasGallery()) &&
    !GUIState.showFlowchart &&
    !GUIState.showPanicOverlay;

  useEffect(() => {
    initializeScript();
  }, []);

  useEffect(() => {
    document.body.classList.toggle('wg-gameplay', gameplay);
    document.dispatchEvent(new Event('webgal-layout-change'));
  }, [gameplay]);
  return (
    <div className="App">
      <Translation />
      <Stage />
      <BottomControlPanel />
      <BottomControlPanelFilm />
      <PluginSlot name="app-overlay" />
      <Backlog />
      <Title />
      <Logo />
      <Extra />
      <Menu />
      <GlobalDialog />
      <PanicOverlay />
      <DevPanel />
    </div>
  );
}
