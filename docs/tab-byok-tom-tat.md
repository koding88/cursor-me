# Tóm tắt: đưa Cursor Tab về BYOK / local

**Làm được, và phần lớn hạ tầng đã có trong Cursor++.** BYOK nghĩa là tự mang API key hoặc model của mình. Nên bắt đầu bằng một model điền mã chạy trên máy. Chưa biết gợi ý có đủ nhanh và đủ hay không, vì chưa chạy với Cursor thật và model thật.

![Đường đi của một yêu cầu gợi ý Tab](images/tab-byok/01-kien-truc-tab.svg)

## Tab đang chạy thế nào

Khi anh gõ, Cursor gom file đang mở, vị trí con trỏ, lịch sử sửa và lỗi linter, rồi gửi một request tên `StreamCpp`. Server trả về các đoạn "thay dòng X đến Y bằng nội dung này". Cursor đợi đủ một đoạn rồi mới hiện gợi ý.

Request này chỉ cần HTTP/1.1. Cursor++ đã ép Cursor dùng HTTP/1.1, nên bộ chặn sẵn có bắt được nó.

## Điều cần biết ngay

**Bật Cursor++ hiện nay chưa làm Tab riêng tư.** `StreamCpp` chưa có trong danh sách chặn, nên mã nguồn vẫn tới server Cursor, kể cả khi privacy mode bật. Em cũng không thấy bước che mật khẩu hay API key trước khi gửi.

![Dữ liệu trong gói StreamCpp](images/tab-byok/02-ban-do-du-lieu-rieng-tu.svg)

## Còn thiếu gì

1. Rule chặn `StreamCpp`, thêm ở hai file danh sách.
2. Handler dịch request sang model và dịch kết quả về định dạng Tab.
3. Thời gian chờ gộp phím trong cấu hình. Hiện là 0, nên mỗi phím có thể sinh một request.
4. Chặn hẳn telemetry `CppAppend`. Hiện chỉ có privacy mode giữ nó lại.

## Chọn phương án nào

![Bốn phương án BYOK cho Tab](images/tab-byok/03-phuong-an-byok.svg)

| Phương án | Khi nào chọn |
|---|---|
| **B. Model trên máy** (nên làm trước) | Cần riêng tư, offline |
| A. API đám mây | Máy yếu, chấp nhận gửi mã cho nhà cung cấp |
| C. Lai | Sau khi A và B đã ổn |
| D. Model chuyên sửa mã | Cần đổi tên nhiều chỗ, nhảy tới chỗ sửa kế |

A và B chỉ điền tại con trỏ. Muốn đủ như Tab gốc thì cần D, và D là phần khó đoán nhất.

## Đăng nhập

Có thể bỏ tài khoản Cursor thật, vì Tab chỉ kiểm tra có token hay không và Cursor++ đã cấp token giả. Không bỏ được trạng thái đăng nhập nếu không vá thêm giao diện.

## Đã kiểm chứng tới đâu

- **Đã chạy:** 18/18 kịch bản giao thức đạt, dùng chính mã đọc phản hồi của Cursor với dữ liệu tự dựng.
- **Chưa chạy:** Cursor thật, model thật, bắt gói mạng.
- **Không thể biết từ snapshot:** model và prompt thật của Cursor.

## Bước tiếp theo

Làm bước 0: thêm rule và handler trả một gợi ý cố định. Nếu gợi ý đó hiện trong Cursor thì toàn bộ đường đi đã thông. Em cần khoảng 3–5 phút để viết và chạy test tự động; anh cần mở Cursor để xác nhận.

Sau đó gắn model local, rồi đo độ trễ và tỉ lệ nhận trước khi làm thêm.

Chi tiết và bằng chứng: [tab-byok-chi-tiet.md](tab-byok-chi-tiet.md). Bổ sung 31/12: [mô phỏng 44 kịch bản, hạn mức Tab và model auto/fast](tab-byok-mo-phong-han-muc-va-model.md).
