# OmniLife Mobile Backend

API dành cho Gia đình, Tài xế và Quản lý đội xe. Backend chạy trên Node.js 24+ và lưu dữ liệu bằng SQLite. Bản này chạy một tiến trình backend và tự tạo cơ sở dữ liệu vào lần khởi động đầu.

## Chạy trên Windows

Mở PowerShell trong thư mục mobile-backend.

~~~powershell
npm ci
npm test
npm start
~~~

Máy chủ mặc định chạy ở http://127.0.0.1:8787/v1. Kiểm tra bằng lệnh sau.

~~~powershell
Invoke-RestMethod http://127.0.0.1:8787/v1/health
~~~

Flutter trên Android Emulator dùng http://10.0.2.2:8787/v1 để truy cập máy chủ Windows. Bản debug của app có thể cần cho phép HTTP nội bộ. Khi triển khai cho thiết bị thật, đặt API sau HTTPS và trỏ app về địa chỉ backend đó. MOBILE_ORIGINS trong .env chỉ cần cho Flutter Web, điền danh sách origin cách nhau bằng dấu phẩy.

Dữ liệu mặc định ở data/mobile.sqlite. Các tệp cấu hình của backend web hiện có độc lập với cấu hình của API này. .env.example liệt kê các thiết lập có thể thay đổi. Các thời điểm JSON đều dùng Unix milliseconds. Mọi API dưới đây dùng tiền tố /v1.

## Backend HTTPS và APK phát hành

Máy chủ cần Node.js 24 và một thư mục lưu bền cho SQLite. Bắt đầu với cơ sở dữ liệu riêng cho môi trường phát hành. Đưa API qua HTTPS và đặt `MOBILE_ORIGINS` bằng origin HTTPS của bảng điều khiển nếu phục vụ web qua reverse proxy. Triển khai một tiến trình backend cho mỗi tệp SQLite.

Thư mục này có Dockerfile chạy bằng người dùng `node`. Gắn volume ghi được vào `/var/lib/omnilife` để lưu dữ liệu lâu dài. Backend nhận cổng qua `MOBILE_PORT` hoặc `PORT`, mặc định 8787. Dùng `GET /v1/health` để kiểm tra dịch vụ. Với backend nằm sau proxy HTTPS và lắng nghe trên loopback, đặt `MOBILE_LOCAL_ADMIN=0` trên tiến trình API công khai. Chủ hệ thống có thể chạy giao diện quản trị riêng trên cổng cục bộ.

Từ thư mục `mobile-app`, build APK sau khi xác nhận API HTTPS hoạt động.

~~~powershell
flutter build apk --release --dart-define=OMNILIFE_API=https://DIA_CHI_BACKEND/v1
~~~

Android đọc cấu hình ký bản phát hành từ `android/key.properties` hoặc cấu hình OmniLife trong hồ sơ Windows. Dùng cùng khóa ký cho các lần cập nhật. APK nằm ở `build/app/outputs/flutter-apk/app-release.apk`.

## Tài khoản và phân quyền

### Quản trị hệ thống trên máy chạy OmniLife

Chạy `npm start` trong thư mục `mobile-backend`, sau đó mở [trang quản trị cục bộ](http://127.0.0.1:8787/admin). Trang dùng cùng cơ sở dữ liệu với API mobile. Tài khoản quản trị hệ thống được cấp riêng trên máy chủ. Chủ đội xe vẫn dùng tài khoản thường để điều hành đội của mình.

Tạo hoặc đổi mật khẩu tài khoản quản trị bằng PowerShell. Lệnh giữ mật khẩu ngoài mã nguồn và thu hồi mọi phiên quản trị của tài khoản đó.

~~~powershell
$env:OMNILIFE_ADMIN_SETUP_PASSWORD = Read-Host 'Mật khẩu quản trị mới' -MaskInput
try { npm run admin -- --set-account admin } finally { Remove-Item Env:OMNILIFE_ADMIN_SETUP_PASSWORD }
~~~

Đường dẫn `/admin` chỉ được bật khi backend lắng nghe trên `127.0.0.1`. Nếu backend cần lắng nghe trên mạng, chạy `npm run admin` để dùng [trang quản trị riêng](http://127.0.0.1:8789/admin/) trên máy chủ. Danh sách hiển thị tên, liên hệ, ngày đăng ký, vai trò và nhóm. Mã mời tài xế chưa dùng được đếm riêng.

Trên Android Emulator, nhập tên và mật khẩu quản trị ngay ở màn hình Đăng nhập. Vai trò Bố mẹ, Tài xế hoặc Quản lý đội xe được chọn trên màn hình không ảnh hưởng tới quyền quản trị. Các API `/v1/system-admin/` yêu cầu phiên quản trị riêng và backend cục bộ. Mục **Phân tích** tổng hợp sự kiện đã đồng bộ theo ngày Việt Nam trong 7, 14 hoặc 30 ngày. Kỳ trước dùng cùng độ dài, tính tới cùng thời điểm trong ngày để so sánh.

Trên web, chọn **Phân tích** cạnh **Tài khoản** để xem cùng dữ liệu theo Góc học hoặc Tài xế. Chọn ngày trong biểu đồ để xem số lượt đã ghi nhận.

### Tài khoản của người dùng

POST /auth/register nhận name, email, password và mode là family hoặc driver. Mật khẩu dài từ 10 đến 128 ký tự. POST /auth/login nhận email và password. Hai API trả về user, workspaces, token và expiresAt. Lưu token vào kho bảo mật của hệ điều hành và gửi Authorization: Bearer <token>. GET /me tải lại vai trò và nhóm. POST /auth/logout thu hồi phiên hiện tại.

Một tài khoản có thể thuộc nhiều gia đình hoặc đội xe. App chọn giao diện dựa trên workspace.kind và workspace.role. Vai trò được backend cấp theo nhóm.

### Đăng nhập và khôi phục trên Android

Sao chép các thiết lập cần dùng từ `.env.example` sang `.env` trong `mobile-backend`, điền thông tin nhà cung cấp rồi khởi động lại backend. `GET /v1/auth/config` cho biết phương thức nào đã có cấu hình.

| Phương thức | Thiết lập |
|---|---|
| Google | Tạo OAuth client loại Android cho `vn.omnilife.omnilife_mobile` với SHA-1 của chứng chỉ ký đúng bản APK. Trong cùng dự án Google Cloud, tạo OAuth client loại Web và đặt client ID của nó vào `OMNILIFE_GOOGLE_CLIENT_ID`. Nếu ứng dụng Google đang ở chế độ thử nghiệm, thêm Google Account sẽ dùng thử vào danh sách người thử nghiệm. |
| Số điện thoại | Tạo Verify Service trong Twilio. Điền `OMNILIFE_SMS_ACCOUNT`, `OMNILIFE_SMS_TOKEN`, `OMNILIFE_SMS_SERVICE`. OTP có hiệu lực tối đa 10 phút. App chấp nhận số Việt Nam dạng `0xxxxxxxxx` hoặc số dạng quốc tế. |
| Quên mật khẩu | Điền `OMNILIFE_SMTP_HOST`, `OMNILIFE_SMTP_PORT`, `OMNILIFE_SMTP_FROM` và thông tin SMTP nếu cần. Đặt `OMNILIFE_RESET_KEY` thành chuỗi ngẫu nhiên riêng, giữ ổn định giữa các lần khởi động. Mã email dùng một lần trong 12 phút. Đổi mật khẩu thu hồi các phiên cũ. |

Bố mẹ và quản lý có thể tạo tài khoản bằng Google hoặc số điện thoại. Tài xế mới kích hoạt bằng mã quản lý cấp. Tài khoản đã có vào **Tài khoản** trên app để liên kết phương thức mới. Nếu email Google trùng một tài khoản đã có, đăng nhập OmniLife rồi thực hiện liên kết. Tài khoản chỉ có số điện thoại tiếp tục đăng nhập qua OTP SMS.

Các API gồm `POST /auth/google`, `POST /auth/phone/start`, `POST /auth/phone/verify`, `POST /auth/password/start` và `POST /auth/password/reset`. Google và SMS chỉ tạo tài khoản khi yêu cầu xác thực gửi `register: true` từ màn hình Đăng ký. `npm test` sử dụng bộ xác thực và bộ gửi mô phỏng. Kiểm thử OAuth, giao SMS và giao email trên thiết bị thật cần các tài khoản nhà cung cấp đã cấu hình.

[Google Sign-In cho Android](https://pub.dev/packages/google_sign_in_android), [Twilio Verify](https://www.twilio.com/docs/verify/api), [Nodemailer SMTP](https://nodemailer.com/smtp)

| API | Chức năng |
|---|---|
| POST /workspaces | Gửi kind là family hoặc fleet và name. Người tạo nhận vai trò parent hoặc manager. |
| GET /workspaces/{workspaceId}/members | Phụ huynh hoặc quản lý xem thành viên trong nhóm. |
| POST /workspaces/{workspaceId}/invitations | Tạo mã mời dùng một lần, có hiệu lực 24 giờ. Nhóm gia đình mời parent. Đội xe mời driver hoặc manager. |
| POST /invitations/accept | Tài khoản nhận lời mời gửi code. |
| DELETE /workspaces/{workspaceId}/members/{userId} | Quản lý gỡ tài xế sau khi chuyến đã kết thúc. |

## Ghép camera và GPS

1. Quản lý hoặc phụ huynh gọi POST /workspaces/{workspaceId}/devices với label, kind và vehicleId nếu là thiết bị của xe. kind là family_camera, driver_camera, driver_gps hoặc driver_unit. driver_unit có thể gửi cả sự kiện camera cabin và vị trí.
2. Thiết bị gửi code tới POST /devices/pair trong vòng 10 phút. API trả token riêng cho thiết bị. Thiết bị lưu token và gửi Authorization: Bearer <token> trong các yêu cầu sau.
3. Thiết bị gọi POST /device/heartbeat định kỳ hoặc đọc GET /device/status. Thiết bị cabin đọc trạng thái chuyến và yêu cầu dừng qua /device/status. Sau khi phát lời nhắc yêu cầu dừng, thiết bị gọi POST /device/stops/{stopId}/ack để admin thấy thiết bị đã nhận.
4. GET /workspaces/{workspaceId}/devices hiển thị thiết bị đã ghép và thời điểm kết nối gần nhất. DELETE /workspaces/{workspaceId}/devices/{deviceId} thu hồi quyền của thiết bị.

Phần mềm chạy tại nhà hoặc trên xe chịu trách nhiệm lấy luồng camera và phát cảnh báo tại chỗ. Bộ kết nối ONVIF/RTSP hoặc SDK hãng camera gửi kết quả qua các API này. API đã được kiểm thử với dữ liệu giả lập. Model camera cụ thể cần có bộ kết nối tương ứng.

## Góc học và sự kiện camera

Thiết bị gọi POST /device/events với eventId duy nhất trên thiết bị, type, observedAt và ảnh JPEG/PNG base64 ở trường photo nếu có. Khi gửi lại sau lỗi mạng, dùng cùng eventId để tránh tạo trùng. Ảnh giới hạn khoảng 300 KB và được mở qua API yêu cầu đăng nhập. Ảnh có thời hạn lưu 7 ngày.

~~~json
{
  "eventId": "study-permission-001",
  "type": "study.permission_phone",
  "minutes": 5
}
~~~

Camera gia đình có thể gửi study.phone_detected, study.permission_phone, study.permission_away, study.left, study.returned, study.camera_lost và study.camera_restored. Hai loại xin phép cần minutes trong khoảng 1 đến 15. Camera cabin gửi driver.warning với level là early hoặc high, driver.camera_lost và driver.camera_restored trong chuyến đang mở.

| API | Chức năng |
|---|---|
| GET /workspaces/{workspaceId}/events | Xem nhật ký nhóm. Tài xế chỉ xem sự kiện chuyến của mình. |
| GET /workspaces/{workspaceId}/events/{eventId} | Mở chi tiết từ thông báo. photoPath là đường dẫn cần gửi lại Bearer token. |
| POST /workspaces/{workspaceId}/events/{eventId}/decision | Bố mẹ gửi approved là true hoặc false. Quyết định đầu tiên được lưu cùng người duyệt và thời điểm. |
| GET /device/events/{eventId}/decision | Camera gửi yêu cầu đọc kết quả pending, approved hoặc denied. |

## Đội xe, GPS và yêu cầu dừng

Trong app của chủ đội xe, chọn **Thêm xe và cấp tài khoản**. Nhập xe mới hoặc chọn xe chưa phân công, rồi nhập họ tên và email tài xế. Chủ đội sao chép thông tin bàn giao gồm email và mã đăng nhập lần đầu. Tài xế nhập email và dán mã vào ô **Mật khẩu**, sau đó đặt mật khẩu riêng. Xe được phân công ngay khi kích hoạt thành công. Sau khi đồng ý điều khoản trên mobile, app mở màn hình camera hành trình của xe. Mã dùng một lần trong 24 giờ. Chủ đội có thể cấp lại hoặc hủy mã đang chờ.

| API | Chức năng |
|---|---|
| POST /workspaces/{workspaceId}/vehicles | Admin thêm xe với plate và name. |
| POST /workspaces/{workspaceId}/driver-accounts | Chủ đội cấp mã cho name và email, kèm vehicle với plate và name hoặc vehicleId của xe chưa phân công. |
| GET /workspaces/{workspaceId}/vehicles | Admin xem đội xe. Tài xế xem xe được phân công. |
| PUT /workspaces/{workspaceId}/vehicles/{vehicleId}/driver | Admin phân xe cho driverId đã tham gia đội. |
| POST /workspaces/{workspaceId}/trips | Tài xế mở chuyến với vehicleId đã được phân công. |
| GET /workspaces/{workspaceId}/trips | Danh sách chuyến hoặc xe hiện tại. |
| GET /workspaces/{workspaceId}/trips/{tripId} | Vị trí gần nhất, tổng km, trạng thái và yêu cầu dừng. |
| POST /workspaces/{workspaceId}/trips/{tripId}/location | Android của tài xế gửi điểm GPS. |
| POST /device/location | Thiết bị GPS trên xe gửi điểm GPS vào chuyến đang mở. |
| GET /workspaces/{workspaceId}/map | Admin tải toàn bộ xe. Dùng lastPosition để đặt ghim trên Google Maps. |
| GET /workspaces/{workspaceId}/map/live | Admin nhận SSE event fleet khoảng mỗi 3 giây, với Bearer token trong header. Tự kết nối lại khi mất mạng. |
| GET /workspaces/{workspaceId}/trips/{tripId}/route?after={timestamp} | Lấy tối đa 1.000 điểm để vẽ hành trình. Tiếp tục từ nextAfter khi có. |
| POST /workspaces/{workspaceId}/trips/{tripId}/stop | Admin gửi yêu cầu dừng an toàn. minutes mặc định 20, hỗ trợ 1 đến 120. |
| POST /workspaces/{workspaceId}/trips/{tripId}/stop/{stopId}/confirm | Tài xế xác nhận đã đỗ khi có mẫu GPS mới cho thấy xe đứng yên. |
| POST /workspaces/{workspaceId}/trips/{tripId}/stop/{stopId}/resume | Tài xế xác nhận bắt đầu lại khi xe đang đứng yên. |
| POST /workspaces/{workspaceId}/trips/{tripId}/end | Tài xế kết thúc chuyến. Nhật ký lưu cả chất lượng trạng thái lúc kết thúc. |

~~~json
{
  "observedAt": 1796000000000,
  "lat": 10.7769,
  "lon": 106.7009,
  "accuracyM": 6,
  "speedKmh": 42,
  "speedAccuracyKmh": 1.5
}
~~~

Dùng observedAt thực tế do GPS cung cấp. Mỗi chuyến lấy dữ liệu từ một nguồn GPS. Backend bỏ qua gói trùng, gói đến sai thứ tự, điểm nhảy bất thường, và tránh cộng số km qua khoảng mất tín hiệu kéo dài. Hai mẫu tốc độ đáng tin cậy cách nhau ít nhất 8 giây giúp xác định moving hoặc stationary. Nếu mẫu gần nhất quá 30 giây, app hiển thị vị trí cuối và trạng thái unknown.

distanceSinceRequestKm ghi lại quãng đường xe đi thêm sau yêu cầu dừng, đến khi tài xế xác nhận. Khi xe tiếp tục di chuyển sau 30 giây, backend tạo một thông báo cho admin. Xe di chuyển trước khi hết giờ nghỉ sinh cảnh báo riêng. Việc camera nhận yêu cầu, GPS xác nhận xe đứng yên và tài xế xác nhận đã đỗ là ba mốc riêng.

## Thông báo

GET /notifications trả hộp thư gồm notificationId dưới trường id, eventId, workspaceId, type, createdAt và readAt. POST /notifications/{notificationId}/read đánh dấu đã xem.

Để nhận push thật, tạo dự án Firebase của app và cấu hình FCM_PROJECT_ID cùng Application Default Credentials của Google. App mobile gửi FCM token qua PUT /push-token với trường token, và gỡ qua DELETE /push-token khi đăng xuất hoặc đổi tài khoản. Push gồm thông báo và mã sự kiện để mở chi tiết sau khi xác thực trong app. Hàng đợi gửi lưu trong SQLite. Bản kiểm thử dùng bộ gửi giả lập. [Tài liệu Firebase Cloud Messaging HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api)

Với app Android, đăng ký SDK Google Maps ở phía Flutter. Bản đồ chỉ cần lấy vị trí và trạng thái đội xe từ API backend. [Google Maps cho Flutter](https://developers.google.com/maps/flutter-package/overview)

Trước khi mở Internet công cộng, hoàn thiện xác minh email lúc đăng ký, cấu hình các nhà cung cấp cần dùng và sao lưu cơ sở dữ liệu. Chỉ thu vị trí trong chuyến đã mở và phân quyền người xem theo đội xe.


## Ghép camera tương thích RTSP

Mở **Hướng dẫn lắp camera** ngay trong mục Camera trên mobile hoặc web. Cùng một hướng dẫn được trả từ `GET /workspaces/{workspaceId}/camera-guide` và điều chỉnh theo nhóm gia đình hoặc xe.

Trong app, Bố mẹ mở Góc học rồi chọn Gắn camera gia đình. Quản lý hoặc Tài xế mở mục Gắn camera hành trình. Tài xế ghép camera cabin cho xe được phân công.

1. Trên máy kết nối, cài FFmpeg hoặc đặt OMNI_CAMERA_FFMPEG trỏ đến FFmpeg. Máy cần truy cập được camera và API OmniLife.
2. Đặt OMNI_CAMERA_RTSP thành URL RTSP của camera trên máy này. Đặt OMNI_CAMERA_API nếu backend ở địa chỉ khác mặc định.
3. Trong thư mục mobile-backend, chạy **node camera-gateway.cjs --pair MA_GHEP**, thay MA_GHEP bằng mã dùng một lần trên app.
4. Mở mục Thiết bị đã thêm và bấm Xem ảnh kiểm tra. App dùng token tài khoản để tải ảnh riêng tư.

Sau lần đầu, chạy **node camera-gateway.cjs** để dùng tệp ghép mặc định. Dùng --state với tệp riêng khi gắn thêm camera trên cùng máy. Dùng --test-pattern --once để kiểm tra bằng ảnh mô phỏng trước khi cắm camera thật.

GET /workspaces/{workspaceId}/devices/{deviceId}/frame tải ảnh kiểm tra. Bộ kết nối gửi ảnh qua POST /device/camera-check và duy trì trạng thái khi còn đọc được hình. Bộ phân tích AI nhận luồng riêng và gửi các sự kiện qua POST /device/events. Camera hành trình dùng giao thức riêng cần SDK hoặc bộ chuyển đổi của hãng. [Tài liệu RTSP của FFmpeg](https://ffmpeg.org/ffmpeg-protocols.html#rtsp)


## Bản web và app theo vai trò

Đăng nhập web theo [Bố mẹ](http://127.0.0.1:8787/dashboard/bo-me), [Tài xế](http://127.0.0.1:8787/dashboard/tai-xe) hoặc [Chủ đội xe](http://127.0.0.1:8787/dashboard/chu-doi-xe). Hệ thống mở giao diện theo vai trò tài khoản đã được cấp và dùng chung dữ liệu với mobile. Admin dùng trang [Quản trị hệ thống](http://127.0.0.1:8787/admin) để xem toàn bộ tài khoản, nhóm, xe, trạng thái kết nối thiết bị và biểu đồ. Admin có thể thu hồi phiên đăng nhập của một tài khoản trong mục Tài khoản.

Mở http://127.0.0.1:8787/dashboard/ khi backend đang chạy. Dùng cùng tài khoản với app Android. Tài khoản tạo trên màn hình mới gắn với vai trò Bố mẹ hoặc Quản lý đội xe. Tài xế kích hoạt qua email và mã do quản lý cấp. Bản Android thử nghiệm kết nối backend máy tính tại 10.0.2.2:8787 khi chạy trên Android Emulator.

Trong mục Xe và tài xế, quản lý cấp mã kích hoạt có hiệu lực 24 giờ. Tài xế tự đặt mật khẩu. Sau khi kích hoạt, quản lý chọn tài xế trong danh sách để phân xe. Tài xế mở chuyến và bấm Bật định vị. Android hiển thị thông báo hệ thống khi đang ghi vị trí chuyến. Bản đồ web vẽ sơ đồ từ các điểm GPS và có liên kết mở vị trí trong Google Maps.

### Cách quét QR và xem camera

Trên máy đọc được luồng, cấu hình OMNI_CAMERA_RTSP và FFmpeg như phần trên. Chạy **node camera-gateway.cjs --offer** để hiện QR trong terminal. Trên app chọn đúng camera và phạm vi nhóm hoặc xe, rồi quét QR. QR OmniLife có hiệu lực 10 phút. Mục Camera vẫn có lựa chọn Tạo mã ghép cho chiều kết nối từ app sang bộ kết nối.

Bấm vào thiết bị đã ghép để xem ảnh cập nhật. Bộ kết nối gửi khung hình khi có người được quyền mở màn hình xem. Khung hình xem trực tiếp giữ tạm trong bộ nhớ backend. Hệ thống gửi ảnh kiểm tra riêng khi bộ kết nối khởi động. Với model có QR riêng, dùng app của hãng để thiết lập mạng và tìm RTSP hoặc bộ chuyển đổi tương ứng.

### Nhận sự kiện từ màn hình web cũ

Màn hình camera cũ có mục Đăng nhập và theo dõi để mở bảng theo dõi mới. Để chuyển các sự kiện AI đã ghi nhận ở web cũ vào app, khai báo OMNILIFE_STUDY_DEVICE_TOKEN hoặc OMNILIFE_DRIVER_DEVICE_TOKEN trong môi trường của máy chủ web cũ. Mã thiết bị lấy từ bộ kết nối đã ghép. OMNILIFE_MOBILE_API mặc định là API ở máy này. Khởi động lại web cũ sau khi cấu hình. Tài xế cần có một chuyến đang mở để máy chủ nhận cảnh báo cabin. Các lượt đã được web cũ tự cho phép hiện dưới dạng sự kiện đã ghi nhận.

### Thông báo trên điện thoại

Hộp thư dùng API thông báo và sự kiện của backend. Để gửi thông báo khi app ở nền, đăng ký ứng dụng Android trong Firebase. Cấu hình FCM_PROJECT_ID và Google Application Default Credentials trên backend. Cấp app các giá trị OMNI_FCM_PROJECT_ID, OMNI_FCM_API_KEY, OMNI_FCM_APP_ID và OMNI_FCM_SENDER_ID qua dart-define khi build. Dùng cấu hình Firebase Android của dự án khi phát hành. Trong app, mở Thông báo rồi bấm Bật thông báo điện thoại. [Hướng dẫn Firebase cho Flutter](https://firebase.google.com/docs/flutter/setup)

