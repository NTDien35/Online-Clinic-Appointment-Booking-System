# ClinicCare – Online Clinic Appointment Booking System

Hệ thống đặt lịch khám trực tuyến cho phòng khám ngoại trú. Sản phẩm thuộc bài tập lớn môn ICT Project Development (IT6071_TA), Trường Đại học Công nghiệp Hà Nội.

Nhóm K19: Nguyễn Đăng Sơn, Nguyễn Quốc Duy Hoàng, Nguyễn Toàn Diện.

## Chạy hệ thống

Yêu cầu Node.js 22.13 trở lên.

```bash
npm install
npm start
```

Mở http://localhost:3000. Lần chạy đầu, hệ thống tự tạo database SQLite (`data/clinicare.db`) kèm dữ liệu mẫu.

## Tài khoản demo

| Vai trò | Đăng nhập | Mật khẩu |
|---|---|---|
| Admin | admin@cliniccare.vn | Admin@123 |
| Lễ tân | reception@cliniccare.vn | Reception@123 |
| Bác sĩ | an.nguyen@cliniccare.vn | Doctor@123 |
| Bệnh nhân | patient@cliniccare.vn | Patient@123 |

## Lệnh khác

- `npm run dev`: chạy server và tự khởi động lại khi sửa code.
- `npm run seed`: xoá database và nạp lại dữ liệu mẫu (tắt server trước).

## Cấu hình

Không bắt buộc. Muốn đổi cổng hoặc gửi email thật qua SMTP, copy `.env.example` thành `.env` rồi sửa. Khi không cấu hình SMTP, email được lưu thành file trong `data/outbox/` và xem được ở trang Email log của admin.

## Cấu trúc

```
src/      Server Node.js + Express, API, nghiệp vụ, database SQLite
public/   Giao diện HTML/CSS/JS cho bệnh nhân, lễ tân, bác sĩ, admin
```
