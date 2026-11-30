import { useMemo, useReducer, type Dispatch, type ReactNode } from "react";
import { initialRulesEditorState, rulesEditorReducer, type RulesEditorAction } from "./rulesReducer";
import { StateContext, DispatchContext, ReadOnlyContext } from "./rulesEditorHooks";

/** What reading a mapping still does: load it, move around it, and try a document against it. */
const READING: ReadonlySet<RulesEditorAction["type"]> = new Set<RulesEditorAction["type"]>([
  "LOAD",
  "SELECT",
  "HOVER_PATH",
  "SET_SEARCH_SOURCE",
  "SET_SEARCH_TARGET",
  "SET_SOURCE_SAMPLE",
  "PREVIEW_RESULT",
  "SET_TEST_PARTNER",
]);

export function RulesEditorProvider({ children, readOnly = false }: { children: ReactNode; readOnly?: boolean }) {
  const [state, dispatch] = useReducer(rulesEditorReducer, initialRulesEditorState);
  // Read only, a change is dropped here rather than at each control, so one that is missed
  // (a drag, a shortcut) still changes nothing.
  const guarded = useMemo<Dispatch<RulesEditorAction>>(
    () => (readOnly ? (action) => READING.has(action.type) && dispatch(action) : dispatch),
    [readOnly],
  );
  return (
    <ReadOnlyContext.Provider value={readOnly}>
      <StateContext.Provider value={state}>
        <DispatchContext.Provider value={guarded}>{children}</DispatchContext.Provider>
      </StateContext.Provider>
    </ReadOnlyContext.Provider>
  );
}
