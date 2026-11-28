import { Skeleton } from './feedback';

/** Shown while a code-split screen downloads (usually a fraction of a second). */
export function RouteLoading() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-48" />
    </div>
  );
}
