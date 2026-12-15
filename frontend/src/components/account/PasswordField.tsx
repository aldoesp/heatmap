import { PasswordEye } from './PasswordEye'
import { PasswordValue } from './PasswordValue'
import { usePasswordReveal } from './usePasswordReveal'
import './password-reveal.css'

type PasswordFieldProps = {
  label: string
  name: string
  placeholder: string
  autoComplete: string
  minLength?: number
  required?: boolean
}

export function PasswordField({ label, name, placeholder, autoComplete, minLength, required }: PasswordFieldProps) {
  const { visible, animating, value, tick, settle, inputRef, toggle } = usePasswordReveal()

  return (
    <label className="grid gap-2">
      <span className="label">{label}</span>
      <span className="account-password" data-password-animating={animating || undefined}>
        <input
          ref={inputRef}
          className="field"
          name={name}
          type={visible ? 'text' : 'password'}
          placeholder={placeholder}
          autoComplete={autoComplete}
          minLength={minLength}
          required={required}
        />
        <PasswordValue value={value} visible={visible} tick={tick} settle={settle} active={animating} />
        <button
          type="button"
          className="account-password-toggle"
          aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          aria-pressed={visible}
          onClick={toggle}
        >
          <PasswordEye visible={visible} />
        </button>
      </span>
    </label>
  )
}
