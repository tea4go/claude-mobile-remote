import { privacyManager } from '@kit.AppGalleryKit'
import { nativeLifecycle } from './lifecycle'

export async function openAppPrivacyPolicy(): Promise<boolean> {
  try {
    const context = nativeLifecycle.context
    const links = privacyManager.getAppPrivacyMgmtInfo().privacyInfo
    const policy = links.find((link: privacyManager.AppPrivacyLink) =>
      link.type === privacyManager.AppPrivacyLinkType.PRIVACY_STATEMENT_LINK && link.url.startsWith('https://'))
    if (context !== null && policy !== undefined) {
      await context.startAbility({ action: 'ohos.want.action.viewData', uri: policy.url })
      return true
    }
  } catch {
    // AppGallery privacy hosting may be unavailable for sideloaded builds.
  }
  return false
}
