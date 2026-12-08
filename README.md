# OmniLife

OmniLife kết nối Góc học, Góc tài xế và ứng dụng Android. Phụ huynh theo dõi phiên học, tài xế nhận cảnh báo và quản lý đội xe xem thông tin theo quyền được cấp. Web cũng có không gian 3D điều khiển bằng chạm hoặc cử chỉ tay qua camera.

[Mở web OmniLife](https://omnilife.demoweb360.top/) · [Trang quản trị](https://omnilife.demoweb360.top/admin/)

## Chạy cục bộ

Cần Node.js 24 trở lên. Từ thư mục gốc, chạy web rồi mở [localhost:8000](http://127.0.0.1:8000/).

```sh
node server.cjs
```

Mở terminal thứ hai để chạy API và SQLite. API cục bộ mặc định ở cổng `8787`, cùng cổng với trang [đăng nhập theo vai trò](http://127.0.0.1:8787/dashboard/).

```sh
cd mobile-backend
npm ci
npm start
```

Để chạy app, cài Flutter và Android SDK rồi mở Android Emulator. Bản debug dùng `http://10.0.2.2:8787/v1` để kết nối API trên máy tính.

```sh
cd mobile-app
flutter pub get
flutter run
```

## Triển khai

- [Backend Node.js](mobile-backend/README.md) có hướng dẫn cấu hình tài khoản quản trị, thông báo, camera và build Android.
- `php-hosting/` chứa bản API PHP/SQLite dùng cho hosting. Script `build-release.py` chuẩn bị các tệp cho web và backend trong hai thư mục riêng.
- `assets/` và `libs/` chứa mô hình 3D, thư viện web và các mô hình nhận dạng chạy trên trình duyệt.
