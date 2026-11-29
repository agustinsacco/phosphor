import type { ReviewAnswer, ReviewUi } from './session'

type AlertButton = {
  text: string
  style?: 'default' | 'cancel' | 'destructive'
  onPress?: () => void
}
/** The shape of React Native's `Alert.alert`, so the sheet is a system dialog and testable. */
export type SystemAlert = (
  title: string,
  message: string,
  buttons: AlertButton[],
  options: { cancelable: boolean; onDismiss: () => void },
) => void

/**
 * The review sheet as a system alert (UIAlertController, Android AlertDialog): no new UI and
 * nothing the realm can draw over. The first tap or dismissal answers; later ones are ignored.
 */
export function createAlertReviewUi(alert: SystemAlert): ReviewUi {
  return {
    ask: (sheet) =>
      new Promise<ReviewAnswer>((resolve) => {
        const button = (text: string, answer: ReviewAnswer, style: AlertButton['style']) => ({
          text,
          style,
          onPress: () => resolve(answer),
        })
        alert(
          sheet.title,
          sheet.message,
          [
            button('Cancel', 'cancel', 'cancel'),
            button('Deny', 'deny', 'destructive'),
            ...(sheet.approvable ? [button('Approve', 'approve', 'default')] : []),
          ],
          { cancelable: true, onDismiss: () => resolve('cancel') },
        )
      }),
  }
}
