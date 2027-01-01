export type DayCommand =
  | { kind: "add" }
  | { kind: "cancel-booking" }
  | { kind: "edit"; dayId: string }
  | { kind: "move"; dayId: string }
  | { kind: "remove"; dayId: string }
  | { kind: "postpone"; dayId: string }
  | { kind: "cancel"; dayId: string }
  | { kind: "decline"; dayId: string };
