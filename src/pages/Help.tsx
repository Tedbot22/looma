import { useLocation, useNavigate } from 'react-router-dom'
import SupportChat from '../components/SupportChat'

// Customer care as its own full-screen page. Phones come here instead of getting the floating window;
// on a larger screen this page still works, as a centred column.
export default function Help() {
  const navigate = useNavigate()
  const { key } = useLocation()
  // Back to wherever they came from; if they opened this page directly, to the store front.
  const leave = () => (key !== 'default' ? navigate(-1) : navigate('/', { replace: true }))

  return (
    <div className="mx-auto h-dvh max-w-xl bg-white sm:border-x sm:border-gray-100">
      <SupportChat variant="page" onExit={leave} />
    </div>
  )
}
