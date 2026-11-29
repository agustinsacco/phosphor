import Svg, { Circle, Path, Rect } from 'react-native-svg'

export const tabs = ['Home', 'Machines', 'Library', 'Settings'] as const
export type Tab = (typeof tabs)[number]
type IconName = Tab | 'plus' | 'back' | 'next' | 'send'

/** Same 24-unit drawings as the compact shell; RN dimensions are logical pixels. */
export function Icon({ name, color, size = 21 }: { name: IconName; color: string; size?: number }) {
  const drawings = {
    Home: <Path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z" />,
    Machines: (
      <>
        <Rect x="3" y="4" width="18" height="7" rx="1.5" />
        <Rect x="3" y="13" width="18" height="7" rx="1.5" />
        <Path d="M7 7.5h.01M7 16.5h.01" />
      </>
    ),
    Library: <Path d="M5 4h3v16H5zM10 4h3v16h-3z M15.5 5.2l2.9-.8 3.6 14.5-2.9.8z" />,
    Settings: (
      <>
        <Circle cx="12" cy="12" r="3" />
        <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </>
    ),
    plus: <Path d="M12 5v14M5 12h14" />,
    back: <Path d="m14.5 5-7 7 7 7" />,
    next: <Path d="m9.5 5 7 7-7 7" />,
    send: <Path d="M12 19V5m-7 7 7-7 7 7" />,
  }
  return (
    <Svg
      accessible={false}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {drawings[name]}
    </Svg>
  )
}
