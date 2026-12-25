"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * Data the fixture page read on the server, for components deep in the
 * desktop and mobile layouts that would otherwise fetch it after hydration.
 * A context rather than props: both layouts would have to thread it through
 * several levels for the one component that reads it.
 */
export interface FixtureServerData {
  /** Finished matches only: the full-time story's two group docs. */
  fullTimeStory?: {
    liveStats: Record<string, any>;
    moods: Record<string, any> | null;
  } | null;
}

const FixtureServerDataContext = createContext<FixtureServerData>({});

export function FixtureServerDataProvider({
  value,
  children,
}: {
  value: FixtureServerData;
  children: ReactNode;
}) {
  return (
    <FixtureServerDataContext.Provider value={value}>
      {children}
    </FixtureServerDataContext.Provider>
  );
}

export const useFixtureServerData = () => useContext(FixtureServerDataContext);
