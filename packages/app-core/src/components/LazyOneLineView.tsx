// Same lazy pattern as LazyAtlasView: an optional view stays off the boot path.
import { lazy, Suspense } from 'react'

const OneLineViewImpl = lazy(() =>
  import('./OneLineView').then((mod) => ({ default: mod.OneLineView }))
)

export function LazyOneLineView({ isActive }: { isActive: boolean }): JSX.Element {
  return (
    <Suspense fallback={null}>
      <OneLineViewImpl isActive={isActive} />
    </Suspense>
  )
}
