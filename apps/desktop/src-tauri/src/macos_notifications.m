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

// Called only from the native menu. Never request permission while scheduling a signal.
API_AVAILABLE(macos(10.14))
static void request_notification_permission(void *context, AsterismNotificationCompletion completion) {
    static BOOL requesting = NO; // Accessed on the main queue only.
    dispatch_async(dispatch_get_main_queue(), ^{
        UNUserNotificationCenter *center = asterism_notification_center();
        if (!center || requesting) {
            completion(context, AsterismUnavailable);
            return;
        }
        requesting = YES;
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (settings && settings.authorizationStatus == UNAuthorizationStatusNotDetermined) {
                    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert
                                          completionHandler:^(BOOL granted, NSError *error) {
                        dispatch_async(dispatch_get_main_queue(), ^{
                            requesting = NO;
                            completion(context, error ? AsterismUnavailable
                                : granted ? AsterismGranted : AsterismDenied);
                        });
                    }];
                } else {
                    requesting = NO;
                    completion(context, AsterismUnavailable);
                }
            });
        }];
    });
}

void asterism_macos_request_notification_permission(void *context, AsterismNotificationCompletion completion) {
    if (@available(macOS 10.14, *)) {
        request_notification_permission(context, completion);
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
                if (!settings) {
                    completion(context, AsterismUnavailable);
                    return;
                }
                switch (settings.authorizationStatus) {
                    case UNAuthorizationStatusNotDetermined:
                        completion(context, AsterismNotDetermined);
                        return;
                    case UNAuthorizationStatusDenied:
                        completion(context, AsterismDenied);
                        return;
                    case UNAuthorizationStatusAuthorized:
                    case UNAuthorizationStatusProvisional:
                        break;
                    default:
                        completion(context, AsterismUnavailable);
                        return;
                }

                if (checkOnly) {
                    completion(context, AsterismGranted);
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
