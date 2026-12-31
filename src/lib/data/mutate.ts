import { emitSyncEvent } from "@/lib/sync/bus";
import {
  domainsForMutation,
  type MutationName,
} from "@/lib/sync/domains";

/** Every page reads its data in the browser, so the event bus is enough. */
export async function afterSuccessfulMutation(
  mutation: MutationName,
): Promise<void> {
  emitSyncEvent(domainsForMutation(mutation));
}
