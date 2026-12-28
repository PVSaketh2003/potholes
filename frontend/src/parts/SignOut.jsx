import { useLeave } from '../idle.js'
import { go } from '../router.jsx'
import { useToast } from '../ui.jsx'

export default function SignOut() {
  const leave = useLeave(), toast = useToast()
  const click = async () => { try { await leave(); go('/') } catch (e) { toast(`You are still signed in. ${e.message}`, 'bad') } }
  return <button className="btn quiet" data-guide="sign_out" onClick={click}>Sign out</button>
}
