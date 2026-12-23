/**
 * Compatibility entry point for the offline outbox.
 *
 * The implementation lives next to the other outbox modules in `src/store`, because that
 * is where the star and follow controllers live and where every caller imports it from.
 * This file only re-exports it, so the outbox can also be reached as `lib/offlineSyncQueue`.
 */

export * from "../store/offlineSyncQueue";
