use std::sync::Mutex;
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::{define_class, msg_send, rc::Retained, runtime::ProtocolObject, AnyThread};
use objc2_foundation::{NSError, NSObject, NSObjectProtocol, NSString, NSUUID};
use objc2_user_notifications::{
  UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions,
  UNNotificationRequest, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use tauri::AppHandle;
use tokio::sync::oneshot;

use super::system_preferences::{notification_delivery_allowed, notification_permission};

const TASK_NOTICE_PREFIX: &str = "topos-task-";

define_class!(
  #[unsafe(super(NSObject))]
  #[thread_kind = AnyThread]
  struct TaskNotificationDelegate;

  unsafe impl NSObjectProtocol for TaskNotificationDelegate {}

  unsafe impl UNUserNotificationCenterDelegate for TaskNotificationDelegate {
    #[allow(non_snake_case)]
    #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
    fn userNotificationCenter_willPresentNotification_withCompletionHandler(
      &self,
      _center: &UNUserNotificationCenter,
      notification: &UNNotification,
      completion: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
    ) {
      // 主窗口已隐藏时，应用仍可能是系统前台应用。壳已按主窗口状态筛过通知。
      let identifier = notification.request().identifier().to_string();
      completion.call((presentation_options(&identifier),));
    }
  }
);

fn presentation_options(identifier: &str) -> UNNotificationPresentationOptions {
  if identifier.starts_with(TASK_NOTICE_PREFIX) {
    UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List
  } else {
    UNNotificationPresentationOptions::empty()
  }
}

thread_local! {
  // 通知中心只弱引用委托，首次发送时由主线程安装并持有。
  static TASK_NOTIFICATION_CENTER: (Retained<UNUserNotificationCenter>, Retained<TaskNotificationDelegate>) = {
    let delegate = TaskNotificationDelegate::alloc().set_ivars(());
    // SAFETY: 委托无额外状态，使用 NSObject 的初始化方法。
    let delegate: Retained<TaskNotificationDelegate> = unsafe { msg_send![super(delegate), init] };
    let center = UNUserNotificationCenter::currentNotificationCenter();
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    (center, delegate)
  };
}

pub(super) async fn deliver(app: &AppHandle, title: &str, body: String) -> Result<(), String> {
  if !notification_delivery_allowed(notification_permission().await?) {
    return Ok(());
  }
  let (sender, receiver) = oneshot::channel();
  let title = title.to_owned();
  app
    .run_on_main_thread(move || submit(&title, &body, sender))
    .map_err(|error| error.to_string())?;
  tokio::time::timeout(Duration::from_secs(5), receiver)
    .await
    .map_err(|_| "等待系统接收任务通知超时。".to_string())?
    .map_err(|_| "系统未返回任务通知的投递结果。".to_string())?
}

fn submit(title: &str, body: &str, sender: oneshot::Sender<Result<(), String>>) {
  TASK_NOTIFICATION_CENTER.with(|(center, _delegate)| {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    let identifier = NSString::from_str(&format!(
      "{TASK_NOTICE_PREFIX}{}",
      NSUUID::UUID().UUIDString()
    ));
    let request =
      UNNotificationRequest::requestWithIdentifier_content_trigger(&identifier, &content, None);
    let sender = Mutex::new(Some(sender));
    let completion = RcBlock::new(move |error: *mut NSError| {
      // SAFETY: 系统回调中的 NSError 在回调期间可读，空指针表示系统已接受请求。
      let result = unsafe { error.as_ref() }.map_or(Ok(()), |error| {
        Err(error.localizedDescription().to_string())
      });
      if let Ok(mut slot) = sender.lock() {
        if let Some(sender) = slot.take() {
          let _ = sender.send(result);
        }
      }
    });
    center.addNotificationRequest_withCompletionHandler(&request, Some(&completion));
  });
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn 应用仍在前台时只为已通过窗口判定的任务通知请求展示() {
    let options = presentation_options("topos-task-test");
    assert!(options.contains(UNNotificationPresentationOptions::Banner));
    assert!(options.contains(UNNotificationPresentationOptions::List));
    assert!(presentation_options("other-notification").is_empty());
  }
}
