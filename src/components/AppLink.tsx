import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'

type AppLinkProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type'> & {
  to: string
  onClick?: () => void
  children: ReactNode
}

/**
 * In-app navigation rendered as a button.
 *
 * The Browser paints its own link preview (the URL bubble in the bottom-left) for every anchor with
 * an href. This console navigates client-side, so a real <a> buys nothing except that bubble. Keeping
 * href-less buttons means the preview never appears. External destinations stay real anchors because
 * they must be openable in a new tab.
 */
export function AppLink({ to, onClick, children, ...rest }: AppLinkProps) {
  const navigate = useNavigate()
  return (
    <button
      {...rest}
      type="button"
      onClick={() => {
        onClick?.()
        navigate(to)
      }}
    >
      {children}
    </button>
  )
}
