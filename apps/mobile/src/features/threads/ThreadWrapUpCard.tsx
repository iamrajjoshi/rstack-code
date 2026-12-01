import type { WrapUp } from "@t3tools/shared/toolOutput";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

/** The recap `wrap_up` ended a turn with; its buttons send their label as the user's reply. */
export function ThreadWrapUpCard(props: {
  readonly wrapUp: WrapUp;
  /** Resolves whether the reply was sent; null once the buttons no longer answer the thread. */
  readonly onReply: ((label: string) => Promise<boolean>) | null;
}) {
  const [sendingLabel, setSendingLabel] = useState<string | null>(null);
  const { recap, ask, actions } = props.wrapUp;
  const reply = props.onReply;

  return (
    <View className="mb-2 gap-2 rounded-2xl border border-border bg-card px-3.5 py-3">
      <Text selectable className="text-sm text-foreground">
        {recap}
      </Text>
      {ask ? <Text className="font-t3-medium text-sm text-foreground">{ask}</Text> : null}
      {reply && actions ? (
        <View className="flex-row flex-wrap gap-2 pt-0.5">
          {actions.map(({ label }, index) => (
            <Button
              key={label}
              label={label}
              size="compact"
              tone={index === 0 ? "primary" : "secondary"}
              loading={sendingLabel === label}
              disabled={sendingLabel !== null}
              onPress={() => {
                setSendingLabel(label);
                void reply(label).then((sent) => {
                  if (!sent) setSendingLabel(null);
                });
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
