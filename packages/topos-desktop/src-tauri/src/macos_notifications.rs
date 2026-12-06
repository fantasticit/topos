use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::{define_class, msg_send, rc::Retained, runtime::AnyObject, runtime::ProtocolObject, AnyThread};
use objc2_foundation::{NSDictionary, NSError, NSObject, NSObjectProtocol, NSString, NSUUID};
use objc2_user_notifications::{
  UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions,
  UNNotificationRequest, UNNotificationResponse, UNNotificationSound, UNUserNotificationCenter,
  UNUserNotificationCenterDelegate,
};
use tauri::AppHandle;
use tokio::sync::oneshot;

use super::system_preferences::{notification_delivery_allowed, notification_permission};

const TASK_NOTICE_PREFIX: &str = "topos-task-";
/// 通知随身带的任务位置。点开时从这里读，不靠进程内的表——应用重启后点通知中心里
/// 留着的旧通知，也要能打开对应任务。
const WORKSPACE_KEY: &str = "workspaceId";
const SESSION_KEY: &str = "sessionId";

/// 点通知时用来转交「打开任务」。委托是系统回调进来的，拿不到调用方的句柄。
static APP: OnceLock<AppHandle> = OnceLock::new();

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

    /// 用户点了通知：打开通知里记着的那条任务；没有任务位置的只把应用叫到前台。
    #[allow(non_snake_case)]
    #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
    fn userNotificationCenter_didReceiveNotificationResponse_withCompletionHandler(
      &self,
      _center: &UNUserNotificationCenter,
      response: &UNNotificationResponse,
      completion: &DynBlock<dyn Fn()>,
    ) {
      let request = response.notification().request();
      if let Some(app) = APP.get() {
        let target = task_target(&request.identifier().to_string(), &request.content().userInfo());
        match target {
          Some((workspace_id, session_id)) => {
            if let Err(error) = super::open_task::open_task(app, workspace_id, session_id) {
              super::log_line(app, &format!("[后台通知] 打开任务失败：{error}"));
            }
          }
          None => super::show_main_window(app.clone()),
        }
      }
      completion.call(());
    }
  }
);

fn presentation_options(identifier: &str) -> UNNotificationPresentationOptions {
  if identifier.starts_with(TASK_NOTICE_PREFIX) {
    UNNotificationPresentationOptions::Banner
      | UNNotificationPresentationOptions::List
      | UNNotificationPresentationOptions::Sound
  } else {
    UNNotificationPresentationOptions::empty()
  }
}

/// 本应用发出的任务通知里的任务位置；别的通知或缺项一律 `None`。
fn task_target(identifier: &str, info: &NSDictionary) -> Option<(String, String)> {
  if !identifier.starts_with(TASK_NOTICE_PREFIX) {
    return None;
  }
  let read = |key: &str| {
    let key = NSString::from_str(key);
    info
      .objectForKey(&key)
      .and_then(|value| value.downcast::<NSString>().ok())
      .map(|value| value.to_string())
      .filter(|value| !value.is_empty())
  };
  Some((read(WORKSPACE_KEY)?, read(SESSION_KEY)?))
}

fn task_info(workspace_id: &str, session_id: &str) -> Retained<NSDictionary<NSString, NSString>> {
  let keys = [NSString::from_str(WORKSPACE_KEY), NSString::from_str(SESSION_KEY)];
  let values = [NSString::from_str(workspace_id), NSString::from_str(session_id)];
  NSDictionary::from_slices(&[&*keys[0], &*keys[1]], &[&*values[0], &*values[1]])
}

thread_local! {
  // 通知中心只弱引用委托，由主线程安装并持有。
  static TASK_NOTIFICATION_CENTER: (Retained<UNUserNotificationCenter>, Retained<TaskNotificationDelegate>) = {
    let delegate = TaskNotificationDelegate::alloc().set_ivars(());
    // SAFETY: 委托无额外状态，使用 NSObject 的初始化方法。
    let delegate: Retained<TaskNotificationDelegate> = unsafe { msg_send![super(delegate), init] };
    let center = UNUserNotificationCenter::currentNotificationCenter();
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    (center, delegate)
  };
}

/// 启动时在主线程装上委托：应用没在运行时点通知，系统会先拉起应用再回调委托，
/// 等到第一次发通知才装就接不住这一下。
pub(super) fn install(app: &AppHandle) {
  let _ = APP.set(app.clone());
  TASK_NOTIFICATION_CENTER.with(|_| ());
}

pub(super) async fn deliver(
  app: &AppHandle,
  title: &str,
  body: String,
  target: Option<(String, String)>,
) -> Result<(), String> {
  if !notification_delivery_allowed(notification_permission().await?) {
    return Ok(());
  }
  let (sender, receiver) = oneshot::channel();
  let title = title.to_owned();
  app
    .run_on_main_thread(move || submit(&title, &body, target, sender))
    .map_err(|error| error.to_string())?;
  tokio::time::timeout(Duration::from_secs(5), receiver)
    .await
    .map_err(|_| "等待系统接收任务通知超时。".to_string())?
    .map_err(|_| "系统未返回任务通知的投递结果。".to_string())?
}

fn submit(
  title: &str,
  body: &str,
  target: Option<(String, String)>,
  sender: oneshot::Sender<Result<(), String>>,
) {
  TASK_NOTIFICATION_CENTER.with(|(center, _delegate)| {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    // 完成、失败、等待确认都要响：用户低头做别的事时，只有横幅很容易错过。
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    if let Some((workspace_id, session_id)) = target {
      let info = task_info(&workspace_id, &session_id);
      // SAFETY: 键与值都是 NSString，按通用字典交给系统只放宽了类型、不改变内容。
      unsafe { content.setUserInfo(info.cast_unchecked::<AnyObject, AnyObject>()) };
    }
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
    assert!(options.contains(UNNotificationPresentationOptions::Sound));
    assert!(presentation_options("other-notification").is_empty());
  }

  #[test]
  fn 通知随身带的任务位置在点开时原样读回() {
    let info = task_info("工作区", "s1");
    // SAFETY: 与发送时同一种放宽。
    let general = unsafe { info.cast_unchecked::<AnyObject, AnyObject>() };
    assert_eq!(
      task_target("topos-task-1", general),
      Some(("工作区".into(), "s1".into()))
    );
    assert_eq!(task_target("other-notification", general), None);
    let empty = NSDictionary::<AnyObject, AnyObject>::new();
    assert_eq!(task_target("topos-task-1", &empty), None);
    let blank = task_info("", "s1");
    // SAFETY: 同上。
    assert_eq!(task_target("topos-task-1", unsafe { blank.cast_unchecked() }), None);
  }
}
