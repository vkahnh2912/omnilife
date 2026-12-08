const prepareConnector = {
    title: 'Chuẩn bị bộ kết nối',
    body: 'Trên máy đọc được luồng camera, cài Node.js và FFmpeg. Mở thư mục mobile-backend rồi cấu hình địa chỉ luồng RTSP trong OMNI_CAMERA_RTSP. Nếu máy kết nối và backend ở hai máy khác nhau, đặt OMNI_CAMERA_API theo địa chỉ backend mà bộ kết nối truy cập được.',
    command: "$env:OMNI_CAMERA_RTSP = 'rtsp://DIA_CHI_LUONG'\n$env:OMNI_CAMERA_API = 'http://127.0.0.1:8787/v1'",
};
const pairing = {
    title: 'Ghép QR hoặc mã OmniLife',
    body: 'Chạy lệnh tạo QR trên máy kết nối. Trên mobile chọn Quét QR camera. Trên web dán mã hiện dưới QR vào mục Ghép camera. Nếu đã tạo mã trong OmniLife, dùng lệnh --pair với mã đó. Mã có hiệu lực 10 phút.',
    command: 'node camera-gateway.cjs --offer\nnode camera-gateway.cjs --pair MA_GHEP',
};
const checkFrame = {
    title: 'Kiểm tra hình ảnh',
    body: 'Trong Thiết bị đã thêm, chọn camera vừa ghép và bấm Xem camera. Kiểm tra ảnh đúng góc quay và có hình mới. Giữ bộ kết nối chạy khi cần nhận hình hoặc sự kiện.',
};

function cameraGuide(role) {
    const family = role === 'parent';
    return {
        title: family ? 'Lắp camera bàn học' : 'Lắp camera cabin',
        steps: [
            family
                ? { title: 'Chọn góc bàn học', body: 'Đặt camera chắc chắn, nhìn rõ mặt bàn và vùng người học ngồi. Báo cho người trong vùng ghi hình và thử góc quay ở điều kiện ánh sáng thường dùng.' }
                : { title: 'Chọn xe và góc quay cabin', body: 'Thực hiện khi xe đã đỗ. Chọn xe được phân công trong Camera hành trình. Dùng luồng cabin thấy rõ mặt và mắt tài xế. Camera chỉ quay đường phía trước cần thêm một luồng cabin.' },
            {
                title: 'Lấy địa chỉ luồng camera',
                body: 'Dùng app của hãng để kết nối camera với mạng. Kiểm tra model có RTSP hoặc đầu ra tương thích, bật luồng theo hướng dẫn của hãng và lấy URL. Chỉ lưu URL có mật khẩu trên máy chạy bộ kết nối.',
            },
            prepareConnector, pairing, checkFrame,
            ...(!family ? [{
                title: 'Kiểm tra trước khi chạy chuyến',
                body: 'Sau khi thấy hình cabin đúng xe, mở chuyến và bật định vị nếu cần theo dõi hành trình. Camera cần bộ phân tích sự kiện phù hợp để gửi cảnh báo.',
            }] : []),
        ],
        compatibility: 'QR in trên camera thường dùng để cài đặt trong app của hãng. OmniLife ghép từ QR của bộ kết nối. Model chỉ dùng giao thức riêng cần bộ kết nối tương thích.',
    };
}

module.exports = { cameraGuide };
