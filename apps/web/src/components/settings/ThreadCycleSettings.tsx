import { useAtomValue } from "@effect/atom-react";
import { DEFAULT_UNIFIED_SETTINGS, ThreadCycleOrder } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const isThreadCycleOrder = Schema.is(ThreadCycleOrder);

export function ThreadCycleSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut =
    shortcutLabelForCommand(keybindings, "thread.cycle.next") ?? gt`Thread: Cycle Next`;
  const orderLabels: Record<ThreadCycleOrder, string> = {
    recent: gt`Recently viewed`,
    sidebar: gt`Sidebar order`,
  };
  const recent = settings.threadCycleOrder === "recent";

  return (
    <>
      <SettingsRow
        {...setting("thread-cycle-order")}
        description={
          recent
            ? gt`${{ shortcut }} goes back to the thread you viewed before this one, like switching browser tabs. Keep holding the modifier and press Tab again to go further back.`
            : gt`${{ shortcut }} moves to the next thread in the sidebar.`
        }
        resetAction={
          settings.threadCycleOrder !== DEFAULT_UNIFIED_SETTINGS.threadCycleOrder ? (
            <SettingResetButton
              ariaLabel={gt`Reset thread cycling order to default`}
              onClick={() =>
                updateSettings({ threadCycleOrder: DEFAULT_UNIFIED_SETTINGS.threadCycleOrder })
              }
            />
          ) : null
        }
        control={
          <Select
            value={settings.threadCycleOrder}
            onValueChange={(value) => {
              if (isThreadCycleOrder(value)) updateSettings({ threadCycleOrder: value });
            }}
          >
            <SelectTrigger size="sm" className="w-full sm:w-44" aria-label={gt`Cycle threads by`}>
              <SelectValue>{orderLabels[settings.threadCycleOrder]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {ThreadCycleOrder.literals.map((order) => (
                <SelectItem hideIndicator key={order} value={order}>
                  {orderLabels[order]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        {...setting("thread-cycle-switcher")}
        description={
          recent
            ? gt`List recent threads while the modifier is held and open the highlighted one when you let go. When off, each press opens its thread right away.`
            : gt`Only used when cycling through recently viewed threads.`
        }
        resetAction={
          settings.threadCycleSwitcher !== DEFAULT_UNIFIED_SETTINGS.threadCycleSwitcher ? (
            <SettingResetButton
              ariaLabel={gt`Reset thread switcher to default`}
              onClick={() =>
                updateSettings({
                  threadCycleSwitcher: DEFAULT_UNIFIED_SETTINGS.threadCycleSwitcher,
                })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.threadCycleSwitcher}
            disabled={!recent}
            onCheckedChange={(checked) => updateSettings({ threadCycleSwitcher: Boolean(checked) })}
            aria-label={gt`Show thread switcher`}
          />
        }
      />
    </>
  );
}
