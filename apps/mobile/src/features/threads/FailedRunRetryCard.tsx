import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function FailedRunRetryCard(props: {
  readonly error: string | null;
  readonly onRetry: () => Promise<void>;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const retry = async () => {
    if (pending) return;
    setPending(true);
    await props.onRetry();
    setPending(false);
  };
  return (
    <View className="mx-3 mb-2 flex-row items-center gap-3 rounded-xl border border-danger-border bg-screen p-3">
      <Text numberOfLines={2} className="min-w-0 flex-1 text-sm text-destructive">
        {props.error ?? gt("The last turn failed.")}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: pending }}
        disabled={pending}
        hitSlop={8}
        onPress={() => void retry()}
        className="min-h-11 justify-center active:opacity-70"
      >
        <Text
          className={
            pending
              ? "text-sm font-t3-medium text-foreground-muted"
              : "text-sm font-t3-medium text-primary"
          }
        >
          <T>Retry</T>
        </Text>
      </Pressable>
    </View>
  );
}
