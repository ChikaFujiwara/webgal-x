import { FC, Fragment, useEffect, useState } from 'react';
import { WebGAL } from '@/Core/WebGAL';

export interface IPluginSlotProps {
  readonly name: string;
}

/**
 * Mount point for optional UI components registered by plugins via `uiSlots`
 * or `ctx.registerUISlot(slot, id, Component)`.
 */
export function PluginSlot({ name }: IPluginSlotProps) {
  const [, setVersion] = useState(0);

  useEffect(() => {
    return WebGAL.pluginHost.subscribeUISlots(() => setVersion((v) => v + 1));
  }, []);

  const entries = WebGAL.pluginHost.getUISlots<FC>(name);
  if (entries.length === 0) {
    return null;
  }

  return (
    <>
      {entries.map((entry) => {
        const Comp = entry.renderer;
        return (
          <Fragment key={entry.id}>
            <Comp />
          </Fragment>
        );
      })}
    </>
  );
}
