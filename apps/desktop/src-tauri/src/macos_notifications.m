#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#import <dispatch/dispatch.h>

// Keep these results in sync with the Rust bridge in notifications.rs.
enum {
    AsterismAccepted = 0,
    AsterismNotDetermined = 1,
    AsterismDenied = 2,
    AsterismUnavailable = 3,
    AsterismGranted = 4,
    AsterismPromptAnswered = 5,
    AsterismPromptPending = 6,
    AsterismSuperseded = 7,
};

typedef void (*AsterismNotificationCompletion)(void *context, int status);

API_AVAILABLE(macos(10.14))
@interface AsterismNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation AsterismNotificationDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    if (@available(macOS 11.0, *)) {
        completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
    } else {
        completion(UNNotificationPresentationOptionAlert);
    }
}
@end

API_AVAILABLE(macos(10.14))
static UNUserNotificationCenter *asterism_notification_center(void) {
    // A standalone dev/test executable has no .app identity. On some macOS versions
    // currentNotificationCenter raises an Objective-C exception in that environment.
    NSBundle *bundle = NSBundle.mainBundle;
    if (!bundle.bundleIdentifier || ![bundle.bundleURL.pathExtension isEqualToString:@"app"]) {
        return nil;
    }
    @try {
        return UNUserNotificationCenter.currentNotificationCenter;
    } @catch (NSException *exception) {
        return nil;
    }
}

void asterism_macos_init_notifications(void) {
    if (@available(macOS 10.14, *)) {
        UNUserNotificationCenter *center = asterism_notification_center();
        if (center && !center.delegate) {
            static AsterismNotificationDelegate *delegate;
            delegate = [AsterismNotificationDelegate new];
            center.delegate = delegate;
        }
    }
}

API_AVAILABLE(macos(10.14))
static int authorization_result(UNNotificationSettings *settings) {
    if (!settings) return AsterismUnavailable;
    switch (settings.authorizationStatus) {
        case UNAuthorizationStatusNotDetermined:
            return AsterismNotDetermined;
        case UNAuthorizationStatusDenied:
            return AsterismDenied;
        case UNAuthorizationStatusAuthorized:
        case UNAuthorizationStatusProvisional:
            return AsterismGranted;
        default:
            return AsterismUnavailable;
    }
}

// Menu clicks overlap, since every settings read and the prompt are asynchronous. All of this
// state is accessed on the main queue only.
static NSUInteger clickCount = 0;
static NSUInteger unansweredClick = 0; // The newest click that still waits for its read, or 0.
static NSUInteger closedPrompts = 0;
static BOOL promptOpen = NO;

API_AVAILABLE(macos(10.14))
static void open_permission_prompt(UNUserNotificationCenter *center, void *context,
                                   AsterismNotificationCompletion completion) {
    promptOpen = YES;
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert
                          completionHandler:^(BOOL granted, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            promptOpen = NO;
            closedPrompts++;
            NSUInteger clicksBefore = clickCount;
            BOOL clickWaiting = unansweredClick != 0;
            if (!error) {
                completion(context, AsterismPromptAnswered);
                return;
            }
            // A refusal in the prompt also arrives as an error. Only a permission that is still
            // undecided afterwards means that macOS could not ask.
            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    int result = authorization_result(settings);
                    BOOL answered = result == AsterismDenied || result == AsterismGranted;
                    // A click that read the permission after the prompt closed knows better than
                    // this late result. It may have its answer already, or still wait for it.
                    BOOL overtaken = clickWaiting || clickCount != clicksBefore;
                    if (overtaken && (!answered || !unansweredClick)) {
                        completion(context, AsterismSuperseded);
                    } else {
                        completion(context, answered ? AsterismPromptAnswered : AsterismUnavailable);
                    }
                });
            }];
        });
    }];
}

// Reports the current permission, and prompts only while it is undecided. An undecided read from
// before a prompt closed is out of date: it is repeated without permission to prompt.
API_AVAILABLE(macos(10.14))
static void answer_click(UNUserNotificationCenter *center, NSUInteger click, BOOL mayPrompt,
                         void *context, AsterismNotificationCompletion completion) {
    NSUInteger closedBefore = closedPrompts;
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (click != unansweredClick) {
                completion(context, AsterismSuperseded); // A newer click has the newer answer.
                return;
            }
            int result = authorization_result(settings);
            if (result == AsterismNotDetermined) {
                if (promptOpen) {
                    result = AsterismPromptPending;
                } else if (closedBefore != closedPrompts) {
                    answer_click(center, click, NO, context, completion);
                    return;
                } else if (!mayPrompt) {
                    result = AsterismUnavailable;
                } else {
                    unansweredClick = 0;
                    open_permission_prompt(center, context, completion);
                    return;
                }
            }
            unansweredClick = 0;
            completion(context, result);
        });
    }];
}

// Called only for the native menu. Never request permission while scheduling a signal.
// A recheck follows a closed dialog. It counts as the newest click, so that a real click after it
// overtakes it, but it never prompts and gives way to a click that still waits for its answer.
API_AVAILABLE(macos(10.14))
static void request_notification_permission(BOOL recheck, void *context,
                                            AsterismNotificationCompletion completion) {
    dispatch_async(dispatch_get_main_queue(), ^{
        UNUserNotificationCenter *center = asterism_notification_center();
        if (!center) {
            completion(context, AsterismUnavailable);
            return;
        }
        if (recheck && unansweredClick) {
            completion(context, AsterismSuperseded);
            return;
        }
        unansweredClick = ++clickCount;
        answer_click(center, unansweredClick, !recheck, context, completion);
    });
}

void asterism_macos_request_notification_permission(void *context, AsterismNotificationCompletion completion) {
    if (@available(macOS 10.14, *)) {
        request_notification_permission(NO, context, completion);
    } else {
        completion(context, AsterismUnavailable);
    }
}

void asterism_macos_recheck_notification_permission(void *context, AsterismNotificationCompletion completion) {
    if (@available(macOS 10.14, *)) {
        request_notification_permission(YES, context, completion);
    } else {
        completion(context, AsterismUnavailable);
    }
}

API_AVAILABLE(macos(10.14))
static void schedule_notification(const char *title, const char *body, void *context,
                                  AsterismNotificationCompletion completion) {
    @autoreleasepool {
        // Copy the UTF-8 before Rust drops the buffers at the end of the FFI call.
        BOOL checkOnly = title == NULL && body == NULL;
        NSString *notificationTitle = title ? [NSString stringWithUTF8String:title] : nil;
        NSString *notificationBody = body ? [NSString stringWithUTF8String:body] : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            UNUserNotificationCenter *center = asterism_notification_center();
            if (!center || (!checkOnly && (!notificationTitle || !notificationBody))) {
                completion(context, AsterismUnavailable);
                return;
            }

            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                int result = authorization_result(settings);
                if (checkOnly || result != AsterismGranted) {
                    completion(context, result);
                    return;
                }
                UNMutableNotificationContent *content = [UNMutableNotificationContent new];
                content.title = notificationTitle;
                content.body = notificationBody;
                UNNotificationRequest *request =
                    [UNNotificationRequest requestWithIdentifier:NSUUID.UUID.UUIDString
                                                         content:content
                                                         trigger:nil];
                [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
                    if (!error) {
                        completion(context, AsterismAccepted);
                    } else if ([error.domain isEqualToString:UNErrorDomain] &&
                               error.code == UNErrorCodeNotificationsNotAllowed) {
                        completion(context, AsterismDenied);
                    } else {
                        completion(context, AsterismUnavailable);
                    }
                }];
            }];
        });
    }
}

void asterism_macos_schedule_notification(const char *title, const char *body, void *context,
                                          AsterismNotificationCompletion completion) {
    if (@available(macOS 10.14, *)) {
        schedule_notification(title, body, context, completion);
    } else {
        completion(context, AsterismUnavailable);
    }
}
