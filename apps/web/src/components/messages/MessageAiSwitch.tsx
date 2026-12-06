import { Button, Icon } from "@event-management/ui";

export function MessageAiSwitch({
  enabled,
  saving,
  disabled = false,
  showAction = false,
  onToggle,
}: {
  enabled: boolean;
  saving: boolean;
  disabled?: boolean;
  showAction?: boolean;
  onToggle: () => void;
}) {
  if (showAction)
    return (
      <Button
        variant="secondary"
        size="small"
        icon="spark"
        disabled={disabled}
        pending={saving}
        onClick={onToggle}
      >
        {enabled ? "Turn AI off" : "Turn AI on"}
      </Button>
    );

  return (
    <Button
      variant="plain"
      className="message-ai-switch"
      role="switch"
      aria-label="AI replies"
      aria-checked={enabled}
      aria-busy={saving}
      title={enabled ? "AI replies on" : "AI replies off"}
      disabled={saving || disabled}
      onClick={onToggle}
    >
      <span aria-hidden="true">AI</span>
      <span className="message-ai-switch-track">
        <span className="message-ai-switch-thumb">
          <Icon name={saving ? "spinner" : "spark"} size={14} />
        </span>
      </span>
    </Button>
  );
}
