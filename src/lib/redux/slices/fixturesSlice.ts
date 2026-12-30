"use client";

import { createSlice, createAsyncThunk, PayloadAction } from "@reduxjs/toolkit";

// --- TYPES ---

interface FixturesState {
  byClubId: {
    [clubId: string]: {
      [year: string]: any[];
    };
  };
  /**
   * `${clubId}_${year}` buckets holding the whole season. A match page adds its
   * own fixture and nothing else, so a bucket existing doesn't mean it's full.
   */
  complete: Record<string, true>;
  loading: boolean;
  loaded: boolean;
  error: string | null;
}

const initialState: FixturesState = {
  byClubId: {},
  complete: {},
  loading: false,
  loaded: false,
  error: null,
};

// --- ASYNC THUNKS ---

export const fetchFixtures = createAsyncThunk(
  "fixtures/fetchAll",
  async (
    { clubId, currentYear }: { clubId: string; currentYear: string },
    { rejectWithValue },
  ) => {
    if (!clubId || !currentYear) {
      console.error("[Fixtures Thunk] Aborted: clubId or currentYear missing", {
        clubId,
        currentYear,
      });
      return rejectWithValue("Invalid parameters provided to fetchFixtures");
    }

    try {
      const res = await fetch(
        `/api/club-fixtures/${encodeURIComponent(clubId)}?season=${encodeURIComponent(currentYear)}`,
      );
      if (!res.ok) throw new Error(`Fixtures request failed (${res.status})`);
      const { fixtures } = (await res.json()) as { fixtures: any[] };

      return { clubId, year: currentYear, fixtures };
    } catch (error: any) {
      console.error("[Fixtures Thunk] Error:", error);
      return rejectWithValue(error.message);
    }
  },
);

// --- SLICE ---

const fixturesSlice = createSlice({
  name: "fixtures",
  initialState,
  reducers: {
    setInitialFixtures(
      state,
      action: PayloadAction<{ clubId: string; year: string; fixtures: any[] }>,
    ) {
      const { clubId, year, fixtures } = action.payload;
      if (!state.byClubId[clubId]) state.byClubId[clubId] = {};
      state.byClubId[clubId][year] = fixtures;
      state.complete[`${clubId}_${year}`] = true;
      state.loaded = true;
    },

    updateSingleFixture(
      state,
      action: PayloadAction<{
        clubId: string | number;
        year: string;
        id: string | number;
        data: any;
      }>,
    ) {
      const { clubId, year, id, data } = action.payload;
      const clubIdStr = String(clubId);
      const fixtureIdStr = String(id);

      if (!state.byClubId[clubIdStr]) {
        state.byClubId[clubIdStr] = {};
      }
      if (!state.byClubId[clubIdStr][year]) {
        state.byClubId[clubIdStr][year] = [];
      }

      const clubFixtures = state.byClubId[clubIdStr][year];
      const index = clubFixtures.findIndex(
        (f) => String(f.id) === fixtureIdStr,
      );

      if (index !== -1) {
        clubFixtures[index] = {
          ...clubFixtures[index],
          ...data,
          id: fixtureIdStr,
        };
      } else {
        clubFixtures.push({
          ...data,
          id: fixtureIdStr,
        });
      }
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchFixtures.pending, (state, action) => {
        // Refreshing a list the page already has: no skeleton.
        const { clubId, currentYear } = action.meta.arg;
        if (state.complete[`${clubId}_${currentYear}`]) return;
        state.loading = true;
        state.loaded = false;
        state.error = null;
      })
      .addCase(fetchFixtures.fulfilled, (state, action) => {
        const { clubId, year, fixtures } = action.payload;
        if (!state.byClubId[clubId]) state.byClubId[clubId] = {};
        state.byClubId[clubId][year] = fixtures;
        state.complete[`${clubId}_${year}`] = true;
        state.loading = false;
        state.loaded = true;
      })
      .addCase(fetchFixtures.rejected, (state, action) => {
        state.loading = false;
        state.loaded = true;
        state.error = action.payload as string;
      });
  },
});

export const { updateSingleFixture, setInitialFixtures } =
  fixturesSlice.actions;
export default fixturesSlice.reducer;
