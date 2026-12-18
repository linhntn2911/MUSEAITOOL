"use strict";

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");

const TEMPLATE_BLUEPRINTS = {
  auto: {
    label: "Tự chọn tối ưu theo sản phẩm",
    geminiDirective: "Tự phân tích sản phẩm trong ảnh thuộc ngành hàng nào rồi chọn nhịp dựng tôn sản phẩm rõ nhất: xen kẽ cảnh đặc tả sản phẩm sắc nét với cảnh người dùng trực tiếp sử dụng đúng công năng thực tế.",
    museStyleDirective: "Nhịp dựng linh hoạt, tự nhiên; xen kẽ đều giữa cảnh quay cận đặc tả sản phẩm ở tiền cảnh và cảnh người dùng trực tiếp sử dụng sản phẩm."
  },
  daily_routine: {
    label: "Nhịp sống hằng ngày (Daily Routine)",
    geminiDirective: "Dựng theo trình tự sinh hoạt sáng/trưa/tối tự nhiên. Cảnh mở đầu đặt sản phẩm nổi bật trong không gian sống, các cảnh giữa là người dùng lấy và sử dụng sản phẩm như thói quen hằng ngày, xen kẽ góc quay cận sản phẩm đang được dùng.",
    museStyleDirective: "Không khí sinh hoạt đời thường ấm áp, ánh sáng tự nhiên ban ngày; camera chuyển động mềm mại theo thói quen sử dụng sản phẩm liên tục, luôn giữ sản phẩm rõ nét ở vị trí trung tâm."
  },
  problem_solution: {
    label: "Gặp bất tiện → Dùng sản phẩm xử lý ngay",
    geminiDirective: "Cảnh 1-2 thể hiện nhanh tình huống thiếu tiện nghi hoặc bất tiện (nhưng sản phẩm vẫn xuất hiện sẵn trong khung hình hoặc được đưa ngay vào tay), các cảnh giữa quay cận người dùng thao tác sản phẩm xử lý gọn gàng, cảnh cuối quay rõ sản phẩm và thành quả.",
    museStyleDirective: "Nhịp chuyển cảnh dứt khoát từ tình huống bất tiện sang giải pháp nhanh gọn; nhấn mạnh khoảnh khắc bàn tay đưa sản phẩm vào trung tâm khung hình và giải quyết vấn đề trực quan."
  },
  pov_first_person: {
    label: "POV góc nhìn thứ nhất (tự tay sử dụng)",
    geminiDirective: "Toàn bộ video quay theo góc nhìn thứ nhất (POV từ mắt người dùng nhìn xuống): hai tay đưa vào khung hình cầm sản phẩm, xoay ngắm chi tiết rồi trực tiếp sử dụng sản phẩm, xen kẽ góc cận sát sản phẩm trên tay.",
    museStyleDirective: "Góc máy POV chủ quan ở tầm mắt nhìn xuống bàn tay người dùng; sản phẩm luôn chiếm vị trí tiền cảnh lớn và rõ nét suốt video, tạo cảm giác người xem đang tự tay sử dụng."
  },
  asmr_closeup: {
    label: "ASMR cận cảnh thao tác & âm thanh thật",
    geminiDirective: "Tập trung 100% vào các cú máy siêu cận (extreme close-up / macro) bàn tay chạm, mở, đặt, sử dụng sản phẩm với chuyển động chậm vừa phải, khoe rõ kết cấu bề mặt, chất liệu và chi tiết sản phẩm.",
    museStyleDirective: "Quay siêu cận macro với độ sâu trường ảnh nông, làm nổi bật kết cấu bề mặt, đường nét sản phẩm và chuyển động bàn tay nhẹ nhàng, giữ âm thanh thao tác môi trường chân thực."
  },
  unboxing_first_use: {
    label: "Mở hộp đập seal → Dùng thử ngay",
    geminiDirective: "Cảnh đầu quay sản phẩm/hộp còn nguyên chỉnh chu, tiếp theo mở ra hoặc lấy sản phẩm ra ngoài, dành 1-2 cảnh quay xoay các mặt khoe hình dáng/chất liệu sản phẩm, rồi người dùng trực tiếp dùng thử ngay và thể hiện sự ưng ý.",
    museStyleDirective: "Nhịp mở hộp hào hứng: quay rõ sản phẩm ngay từ khi mở ra, lia cận các góc cạnh chi tiết rồi chuyển mượt sang thao tác sử dụng thực tế lần đầu."
  },
  before_after: {
    label: "Trước và sau khi sử dụng thực tế",
    geminiDirective: "Cảnh đầu thể hiện trạng thái 'trước' chưa có/chưa dùng sản phẩm, các cảnh giữa quay cận quá trình người dùng trực tiếp sử dụng sản phẩm (sản phẩm luôn hiện rõ), các cảnh cuối cho thấy trạng thái 'sau' gọn đẹp/hiệu quả hơn đặt cạnh sản phẩm.",
    museStyleDirective: "Tạo tương phản thị giác rõ rệt giữa trạng thái trước và sau khi sử dụng; luôn giữ sản phẩm xuất hiện rõ ràng trong phần thao tác chuyển đổi và khung hình kết quả."
  },
  step_by_step: {
    label: "Quy trình từng bước sử dụng chi tiết",
    geminiDirective: "Chia video thành từng bước sử dụng rõ ràng nối tiếp nhau (Bước 1 chuẩn bị → Bước 2 thao tác chính → Bước 3 hoàn thiện), xen kẽ cảnh quay đặc tả riêng sản phẩm trước và sau khi thực hiện các bước.",
    museStyleDirective: "Bố cục hướng dẫn trực quan sạch sẽ, từng bước thao tác mạch lạc, mỗi cảnh quay cố định rõ một thao tác với sản phẩm ở tiền cảnh để người xem dễ làm theo."
  },
  oddly_satisfying: {
    label: "Thao tác mượt mà, gọn gàng, đã mắt",
    geminiDirective: "Ưu tiên các cú máy cận cảnh chuyển động trơn tru, khớp nhịp hoàn hảo khi sản phẩm được đặt, mở, mặc, rót, lắp hoặc vận hành; cắt cảnh nhanh và dứt khoát, sản phẩm chiếm trọn khung hình.",
    museStyleDirective: "Nhịp cắt nhanh, chuẩn xác và thỏa mãn thị giác; tập trung vào các chuyển động mượt mà của sản phẩm và bàn tay ở cự ly gần, kết thúc bằng cú hero shot sản phẩm sắc nét."
  },
  stress_test: {
    label: "Thử nghiệm / kiểm tra thực tế khi dùng",
    geminiDirective: "Đặt sản phẩm vào bài kiểm tra thực tế phù hợp với bản chất của nó (độ bền, độ vừa vặn, khả năng hoạt động liên tục, độ bám/chống thấm/chống nhăn... tùy loại sản phẩm), quay cận sát sản phẩm trong lúc thử nghiệm và kết quả sau thử.",
    museStyleDirective: "Góc quay chân thực kiểu kiểm chứng thực tế: camera giữ sát sản phẩm trong suốt quá trình thao tác kiểm tra để chứng minh chất lượng nhìn thấy được bằng mắt thường."
  },
  old_vs_new: {
    label: "So sánh cách cũ và khi dùng sản phẩm",
    geminiDirective: "Cảnh mở đầu thể hiện cách làm/dùng đồ cũ rườm rà, các cảnh tiếp theo đưa ngay sản phẩm mới vào khung hình với thao tác sử dụng gọn gàng, tiện lợi vượt trội, kết bằng cận cảnh sản phẩm mới nổi bật.",
    museStyleDirective: "Đối lập nhịp điệu rõ rệt: phần đầu hơi lúng túng với cách cũ, phần sau chuyển sang nhịp mượt mà, gọn gàng ngay khi sản phẩm xuất hiện và được sử dụng."
  },
  multi_scene_lifestyle: {
    label: "Dùng ở nhiều bối cảnh (nhà, làm việc, ra ngoài)",
    geminiDirective: "Cho thấy tính đa dụng của sản phẩm: cùng một nhân vật và đúng sản phẩm đó xuất hiện liên tiếp trong 2-3 không gian khác nhau (ở nhà, bàn làm việc, ngoài phố/quán cà phê...), mỗi không gian là một cảnh sử dụng thực tế + cận cảnh sản phẩm.",
    museStyleDirective: "Chuyển đổi bối cảnh sống động (tại nhà → làm việc → ra ngoài) nhưng giữ sản phẩm ở vị trí nổi bật đồng nhất để tạo cảm giác sản phẩm đồng hành mọi lúc mọi nơi."
  },
  busy_quick_fix: {
    label: "Tình huống bận rộn, thao tác nhanh gọn",
    geminiDirective: "Nhịp quay nhanh năng động: nhân vật đang vội chuẩn bị hoặc xử lý việc gấp, lấy ngay sản phẩm ra thao tác dứt khoát trong vài giây, xen kẽ cú cận nhanh vào sản phẩm và kết thúc bằng việc sẵn sàng ra ngoài/hoàn tất.",
    museStyleDirective: "Nhịp dựng nhanh, năng lượng cao; camera di chuyển linh hoạt bắt theo thao tác tay nhanh gọn với sản phẩm luôn rõ nét."
  },
  aesthetic_cinematic: {
    label: "Quay nghệ thuật, ánh sáng đẹp, tôn chi tiết",
    geminiDirective: "Dựng như một video lookbook/cinematic cao cấp: ánh sáng xiên đẹp, chuyển động camera lướt chậm (dolly-in, orbit mượt) quanh sản phẩm, xen cảnh người dùng sử dụng sản phẩm một cách tinh tế, thanh lịch.",
    museStyleDirective: "Phong cách điện ảnh sang trọng, ánh sáng mềm tạo khối đẹp trên bề mặt sản phẩm; camera lướt orbit hoặc push-in chậm rãi tôn trọn đường nét và chất liệu sản phẩm."
  },
  detail_macro: {
    label: "Soi cận cảnh chất liệu & cơ chế hoạt động",
    geminiDirective: "Dành phần lớn thời lượng quay cận và siêu cận sản phẩm ở nhiều góc (mặt trước, góc nghiêng 3/4, chi tiết bề mặt/đường may/nhãn/khớp nối) kết hợp bàn tay xoay, chạm và vận hành trực tiếp sản phẩm.",
    museStyleDirective: "Tập trung tối đa vào sản phẩm ở cự ly gần và siêu cận; camera lia chậm dọc theo thân, chi tiết và cơ chế hoạt động của sản phẩm khi bàn tay tương tác."
  },
  couple_family: {
    label: "Trải nghiệm cùng người thân / gia đình",
    geminiDirective: "Nhân vật chính dùng sản phẩm trong không gian ấm cúng cùng người thân/bạn đồng hành (cùng xem, cùng thử hoặc hỗ trợ nhau sử dụng sản phẩm), vẫn đảm bảo có các cảnh quay cận rõ sản phẩm trên tay và khi đang dùng.",
    museStyleDirective: "Không khí gia đình/bạn bè gần gũi, ánh sáng ấm; xen kẽ khung hình tương tác hai người với các cú quay cận rõ nét sản phẩm đang được sử dụng."
  },
  office_study: {
    label: "Góc làm việc / học tập sử dụng thực tế",
    geminiDirective: "Đặt bối cảnh tại bàn làm việc hoặc góc học tập gọn gàng; nhân vật lấy sản phẩm đặt trên bàn/mang theo bên mình ra sử dụng trực tiếp giữa lúc làm việc, xen kẽ góc quay từ trên xuống (top-down) và cận cảnh sản phẩm trên bàn.",
    museStyleDirective: "Bối cảnh bàn làm việc hiện đại gọn gàng, ánh sáng tự nhiên từ cửa sổ; kết hợp góc quay top-down và góc ngang bàn tay thao tác để sản phẩm nổi bật giữa không gian làm việc."
  },
  travel_outdoor: {
    label: "Mang theo đi chơi, du lịch, ngoài trời",
    geminiDirective: "Nhân vật mang sản phẩm theo khi ra ngoài (cầm trên tay, đeo/mặc, hoặc lấy từ túi/balo ra sử dụng tại quán cà phê, công viên, ngoài trời), có cảnh quay rõ sản phẩm nổi bật dưới ánh sáng tự nhiên ngoài trời.",
    museStyleDirective: "Ánh sáng ngoài trời tươi sáng tự nhiên, hậu cảnh có chiều sâu thoáng đãng; sản phẩm luôn nổi bật ở tiền cảnh khi mang theo và sử dụng ngoài trời."
  },
  humorous_situation: {
    label: "Tình huống hài nhẹ khi sử dụng sản phẩm",
    geminiDirective: "Mở bằng biểu cảm hơi bối rối/lúng túng dễ thương của nhân vật trước một việc nhỏ, ngay sau đó sản phẩm xuất hiện làm điểm nhấn giải quyết nhẹ nhàng, nhân vật gật gù hài lòng; vẫn có đủ cảnh quay cận sản phẩm rõ nét.",
    museStyleDirective: "Nhịp điệu vui tươi, biểu cảm khuôn mặt và ngôn ngữ cơ thể sinh động tự nhiên; xen kẽ nhanh các cú quay cận sản phẩm rõ nét để vừa giải trí vừa tôn sản phẩm."
  },
  gift_surprise: {
    label: "Trao tặng bất ngờ & mở ra dùng ngay",
    geminiDirective: "Cảnh mở đầu là khoảnh khắc trao/nhận sản phẩm đầy hào hứng, sau đó quay cận sản phẩm được cầm trên tay xoay ngắm mọi góc rồi người nhận trực tiếp sử dụng ngay tại chỗ với nụ cười ưng ý.",
    museStyleDirective: "Cảm xúc hào hứng ấm áp: bắt đầu từ cảnh trao sản phẩm ở tiền cảnh, chuyển sang góc cận khoe trọn vẹn hình dáng sản phẩm trên tay rồi quay cảnh dùng thử ngay."
  },
  factory_table: {
    label: "🏭 Người dẫn giới thiệu sản phẩm tại xưởng",
    geminiDirective: "Viết quảng cáo dạng người dẫn đứng trong xưởng sản xuất hoặc khu vực đóng gói sạch sẽ, sản phẩm đặt cố định trên một chiếc bàn trước mặt. Cấu trúc bắt buộc 4 cảnh cho video 20 giây: 0–3s hook ngắn kiểu xả hàng/giới thiệu trực tiếp nhưng không bịa khuyến mãi; 3–8s cận sản phẩm và bao bì; 8–15s người dẫn nói rõ công dụng, cách dùng và điểm nổi bật nhìn thấy được; 15–20s chốt lợi ích và CTA mềm. Lời thoại tiếng Việt tự nhiên, ngắn, nói được trong thời lượng; chỉ nêu thông tin xác thực từ ảnh và yêu cầu người dùng, không tự bịa giá, chứng nhận, nguồn gốc, tồn kho hay công dụng y tế.",
    museStyleDirective: "Bối cảnh xưởng sản xuất/đóng gói sạch sẽ, sáng rõ, có bàn trưng bày ở tiền cảnh. Một người dẫn đứng phía sau bàn, nói tiếng Việt trực tiếp với camera; sản phẩm luôn nằm trên bàn hoặc được nhấc lên bằng hai tay để giới thiệu. Dùng trung cảnh cho người dẫn, cận cảnh sản phẩm và cận chi tiết luân phiên; không biến thành ảnh tĩnh, không đổi bối cảnh giữa cảnh."
  },
  factory_review: {
    label: "🏭 Công xưởng Review — dây chuyền sản xuất",
    geminiDirective: "Viết review quảng cáo dạng phóng sự ngắn trong một nhà xưởng sạch, sáng và đang vận hành. Mở bằng hook xác thực như ‘đang có mặt tại xưởng để xem sản phẩm được hoàn thiện thế nào’, sau đó người review đứng cạnh dây chuyền, cầm đúng sản phẩm mẫu và nói công dụng/điểm nổi bật chỉ dựa trên ảnh và thông tin người dùng cung cấp. Sản phẩm mẫu phải giống tuyệt đối ảnh tham chiếu; các sản phẩm phía sau chỉ là bản sao cùng SKU, không được bịa mẫu khác. Không được khẳng định hàng thật 100%, tiêu chuẩn, chứng nhận, nguồn gốc hay quy mô sản xuất nếu không có bằng chứng. Lời thoại phải đủ hook, mô tả, công dụng, cách dùng, lợi ích và CTA theo thời lượng cảnh; ưu tiên đọc đủ ở 3,5–4,5 từ/giây. Nếu vượt thời lượng, được phép bỏ từ đệm, thay cụm dài bằng từ ngắn đồng nghĩa và gộp câu nhưng phải giữ nguyên ý nghĩa, công dụng và CTA, không được cắt mất ý chính.",
    museStyleDirective: "Video dọc 9:16 phong cách Công Xưởng Review với góc wide 24mm rộng hơn: mở bằng toàn cảnh dây chuyền, trần xưởng và nhiều công nhân; reviewer chỉ chiếm khoảng 20–30% khung hình ở tiền cảnh bên cạnh băng chuyền. Sau đó chuyển medium shot người review nói, close-up nhãn và thao tác, rồi hero shot. Xưởng phải sáng, sạch, có chuyển động dây chuyền và công nhân tự nhiên; không dùng ảnh tĩnh hoặc bối cảnh giả lộn xộn."
  }
};

function getTemplateBlueprint(templateKey) {
  return TEMPLATE_BLUEPRINTS[String(templateKey || "").trim()] || TEMPLATE_BLUEPRINTS.auto;
}

function imagePart(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  const mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  return { inlineData: { mimeType, data: fs.readFileSync(filePath).toString("base64") } };
}

function normalizeScene(scene = {}, index, duration, sceneCount) {
  const step = duration / sceneCount;
  const start = Math.round(index * step * 10) / 10;
  const end = index === sceneCount - 1 ? duration : Math.round((index + 1) * step * 10) / 10;
  return {
    start,
    end,
    purpose: String(scene.purpose || "Sử dụng sản phẩm").trim(),
    visual: String(scene.visual || "Nhân vật sử dụng sản phẩm trong bối cảnh đời thường").trim(),
    action: String(scene.action || "Nhân vật cầm và trực tiếp thao tác sử dụng sản phẩm tự nhiên").trim(),
    camera: String(scene.camera || "Khung hình dọc 9:16, camera chuyển động nhẹ").trim(),
    dialogue: String(scene.dialogue || "").trim()
  };
}

function fitFactoryDialogue(text, maxWords) {
  const clean = String(text || "").replace(/\s+/g, " ").replace(/[“”]/g, "").trim();
  const words = clean ? clean.split(/\s+/) : [];
  if (words.length <= maxWords) return clean;
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept = [];
  let count = 0;
  for (const sentence of sentences) {
    const n = sentence.split(/\s+/).length;
    if (count && count + n > maxWords) break;
    if (count + n <= maxWords) { kept.push(sentence); count += n; }
  }
  if (kept.length) return kept.join(" ");
  // Never cut a sentence in the middle: a complete sentence may be slightly
  // over budget, but an unfinished sentence loses the product meaning.
  return clean;
}

function buildMuseTalkingPrompt(script, options = {}) {
  const duration = Number(options.duration) || 20;
  const blueprint = getTemplateBlueprint(options.template || script.template);
  const hasDialogue = Array.isArray(script.scenes) && script.scenes.some(scene => String(scene.dialogue || "").trim());
  const speechBudget = Math.max(18, Math.floor(duration * 3.2));

  const productShapeLock =
    `[KHÓA CỨNG HÌNH DÁNG, CHI TIẾT & CÁCH SỬ DỤNG ĐÚNG SẢN PHẨM — CẤM BỊA THÊM / CẤM LỆCH]\n` +
    `Sản phẩm là VẬT THỂ CỨNG BẤT BIẾN (rigid object) lấy từ ẢNH SẢN PHẨM gốc. Phải giữ nguyên 100% phom dáng 3D (silhouette), đường viền ngoài, tỷ lệ dài–rộng–cao (aspect ratio), độ dày, độ cong, các góc cạnh, cấu tạo nắp/vòi/quai/đế/nút bấm, màu sắc, chất liệu, nhãn, logo, chữ in, vị trí họa tiết và mọi chi tiết nhìn thấy.\n` +
    (script.visibleParts ? `• BỘ PHẬN THẬT NHÌN THẤY TRONG ẢNH: ${script.visibleParts} (CHỈ được giữ đúng các bộ phận này; bất kỳ chi tiết nào ngoài danh sách và ảnh gốc đều là sai lệch).\n` : "") +
    (script.realUsageProtocol ? `• QUY TRÌNH SỬ DỤNG ĐÚNG NGOÀI ĐỜI THỰC: ${script.realUsageProtocol}.\n` : "") +
    `• TUYỆT ĐỐI CẤM BỊA THÊM CHI TIẾT: chỉ tái hiện ĐÚNG và ĐỦ các bộ phận thật nhìn thấy trong ẢNH SẢN PHẨM gốc. KHÔNG tự vẽ thêm nút bấm, nắp phụ, quai cầm, dây đeo, khóa kéo, đường viền, tem nhãn, chữ giả, họa tiết lạ hay phụ kiện không tồn tại trong ảnh gốc.\n` +
    `• KHÔNG RÕ THÌ ĐỪNG BỊA — CHUYỂN CẢNH AN TOÀN: Nếu mặt sau, đáy hộp hoặc chi tiết nào không thấy rõ trong ảnh gốc thì TUYỆT ĐỐI KHÔNG ĐƯỢC tự vẽ mặt sau hay bịa chi tiết ẩn; giữ sản phẩm quay mặt chính hoặc nghiêng tối đa 25–35 độ để luôn đúng ảnh gốc, ưu tiên cảnh đặt sản phẩm trong bối cảnh thực tế, cầm gọn trên tay và quay cận mặt trước sắc nét.\n` +
    `• SỬ DỤNG ĐÚNG CÔNG NĂNG & LIỀU LƯỢNG THỰC TẾ: Mọi thao tác cầm nắm và sử dụng phải đúng 100% với cách dùng thật ngoài đời (ví dụ: lấy lượng vừa đủ rồi thực hiện đủ bước thoa/chà/cọ/lau/xả/vận hành tương ứng, KHÔNG đổ hết cả chai/lọ vô lý hoặc dùng sai chức năng). Bàn tay nhân vật ôm theo đúng kích thước thật của sản phẩm, không bóp méo sản phẩm để khớp với tay.\n` +
    `• KIỂM TRA TRƯỚC KHI GHÉP: đối chiếu từng cảnh quay với ẢNH SẢN PHẨM gốc; nếu bất kỳ clip nào bịa thêm chi tiết lạ, làm lệch vị trí chi tiết/logo, dùng sai cấu tạo/sai cách dùng hoặc biến dạng hình dáng sản phẩm, BẮT BUỘC loại bỏ và tạo lại clip đó trước khi ghép video cuối. Với video nhiều clip 5–10 giây, clip sau phải tiếp nối đúng khung cuối clip trước, cùng người, sản phẩm, tỷ lệ, vị trí, hướng mặt, ánh sáng và bối cảnh; không dùng ảnh tham chiếu khác hoặc reset cảnh.`;

  const lightingAndCastRule =
    `[ÁNH SÁNG SÁNG SỦA & KHUÔN MẶT NGƯỜI CHÂU Á]\n` +
    `• GÓC QUAY SÁNG SỦA, RÕ NÉT: Toàn bộ video phải quay trong ánh sáng tự nhiên ban ngày hoặc ánh sáng studio dịu sáng sủa, trong trẻo, phơi sáng rõ ràng để nhìn thấy từng chi tiết sản phẩm. TUYỆT ĐỐI TRÁNH khung hình tối, thiếu sáng, ngược sáng làm đen sản phẩm hoặc ám màu nặng.\n` +
    `• NHÂN VẬT NGƯỜI CHÂU Á: Nếu có ảnh NHÂN VẬT đính kèm thì giữ nguyên khuôn mặt người đó; nếu không có ảnh nhân vật riêng, nhân vật xuất hiện phải có khuôn mặt người Châu Á / người Việt Nam tự nhiên, tóc tối màu tự nhiên, ngoại hình gọn gàng đời thường.`;

  const productPresenceRule =
    `[TẦN SUẤT XUẤT HIỆN & CẢNH QUAY SẢN PHẨM — BẮT BUỘC NỔI BẬT]\n` +
    `• Sản phẩm phải xuất hiện RÕ NÉT, NỔI BẬT ở tiền cảnh hoặc trung tâm trong ÍT NHẤT 90%–100% thời lượng video và trong MỌI phân cảnh chính; tuyệt đối không để sản phẩm bị khuất, mờ nhòe hoặc biến mất quá 1 giây.\n` +
    `• Phải có NHIỀU CẢNH QUAY ĐẶC TẢ SẢN PHẨM (Product Hero / Macro Detail / Góc nghiêng 3/4 / Trên tay sử dụng) xen kẽ liên tục với cảnh người dùng thao tác thực tế, giúp người xem nhìn rõ toàn bộ sản phẩm từ nhiều góc độ khác nhau.`;

  const factoryTableRule = (blueprint === TEMPLATE_BLUEPRINTS.factory_table || blueprint === TEMPLATE_BLUEPRINTS.factory_review) ?
    `[FACTORY_TABLETOP_AD_MODE — QUẢNG CÁO NGƯỜI DẪN TẠI XƯỞNG]\n` +
    `• Bối cảnh duy nhất: xưởng sản xuất/đóng gói sạch sẽ, sáng rõ. Với factory_review, mở bằng góc wide 24mm đứng xa để thấy trọn dây chuyền, trần xưởng, lối đi và nhiều công nhân; reviewer chỉ chiếm 20–30% khung hình. Không chuyển sang nhà, studio trống, cửa hàng khác hoặc bối cảnh không liên quan.\n` +
    `• Một người dẫn duy nhất đứng sau bàn, nói trực tiếp với camera bằng tiếng Việt. Người dẫn có đúng hai tay; không thêm tay/ngón/người. Nếu có ảnh nhân vật thì giữ đúng nhân vật và che mặt theo ảnh; nếu không có thì dùng người Việt tự nhiên, ăn mặc gọn gàng.\n` +
    `• Sản phẩm tham chiếu đặt trên bàn ngay từ cảnh đầu, giữ nguyên đúng một sản phẩm/bộ sản phẩm trong ảnh. Chỉ nhấc lên, xoay tối đa 25–35 độ hoặc đặt xuống bằng hai tay; không tái thiết kế, kéo dài, làm mỏng, đổi màu, đổi nhãn, thêm logo/chữ hoặc tạo sản phẩm thứ hai.\n` +
    `• BẮT BUỘC có chuyển động thật: người dẫn chỉ vào chi tiết, nhấc sản phẩm, mở/đóng hoặc thao tác đúng công năng nếu công năng nhìn thấy rõ; camera chuyển từ trung cảnh sang cận cảnh rồi trở lại trung cảnh. Không chỉ zoom/pan trên một ảnh.\n` +
    `• Chỉ đọc đúng lời thoại được cung cấp, không tự thêm tuyên bố “xả lỗ”, giá, phần trăm giảm, chứng nhận, xuất xứ, tồn kho hoặc công dụng y tế nếu không có trong ảnh/kịch bản. Ưu tiên đọc ĐẦY ĐỦ nguyên văn với tốc độ 3,5–4,5 từ/giây. Nếu vẫn vượt thời lượng, phải tự nén lời thoại mà KHÔNG đổi ý: bỏ từ đệm/lặp, thay cụm dài bằng từ ngắn đồng nghĩa, gộp câu và giữ nguyên tên sản phẩm, công dụng, cách dùng, lợi ích và CTA. Không được cắt mất ý chính, bịa thêm hoặc làm sai thông tin.\n` +
    `• Nhịp 20 giây mặc định: hook 0–3s, giới thiệu hình dáng 3–8s, công dụng/cách dùng 8–15s, lợi ích + CTA mềm 15–20s. Với factory_review, mở bằng wide shot 24mm thật rộng thấy quy mô dây chuyền, sau đó medium shot reviewer và close-up sản phẩm; các sản phẩm hậu cảnh chỉ là bản sao cùng SKU. Giữ bàn/dây chuyền, ánh sáng, sản phẩm và người dẫn nhất quán giữa mọi clip ghép. Mỗi clip 10 giây tiếp theo phải nối trực tiếp từ khung cuối clip trước, dùng cùng một ảnh tham chiếu, cùng tỷ lệ bounding-box, vị trí, hướng mặt trước, trang phục, tay và ánh sáng; không reset sang sản phẩm/bối cảnh khác. Trước khi ghép, đối chiếu clip 2 với clip 1 và ảnh gốc, loại clip lệch hoặc chỉ tạo ảnh tĩnh.` : "";

  if (hasDialogue) {
    const sceneLines = script.scenes.map((scene, index) =>
      `CẢNH ${index + 1} (${scene.start}-${scene.end}s)\nMục đích: ${scene.purpose}\nHình ảnh: ${scene.visual}\nHành động: ${scene.action}\nMáy quay: ${scene.camera}\nLời thoại chính xác: “${scene.dialogue}”`
    ).join("\n\n");
    return `[TALKING_AD_MODE — QUẢNG CÁO CÓ NHÂN VẬT NÓI]\n` +
      `Tạo một video quảng cáo sản phẩm dọc 9:16 dài đúng ${duration} giây gồm đủ ${script.scenes.length} cảnh quay sáng sủa, nối tiếp mượt mà, có nhân vật nói tiếng Việt và âm thanh rõ ràng.\n\n` +
      `[VAI TRÒ ẢNH THAM CHIẾU]\nẢnh SẢN PHẨM là nguồn sự thật duy nhất cho sản phẩm. Nếu có ảnh NHÂN VẬT, giữ nguyên khuôn mặt, tóc, vóc dáng và nhận diện của người đó trong toàn bộ video; không thay người giữa các cảnh. Không lấy khuôn mặt hoặc người mẫu in trên bao bì làm nhân vật thật.\n\n` +
      `${lightingAndCastRule}\n\n` +
      `${productShapeLock}\n\n` +
      `${productPresenceRule}\n\n` +
      `${factoryTableRule ? `${factoryTableRule}\n\n` : ""}` +
      `[NHÂN VẬT, THOẠI VÀ KHẨU HÌNH]\nChỉ một nhân vật chính nói (hoặc lồng tiếng xuyên suốt). Tổng lời thoại tối đa ${speechBudget} từ cho video ${duration} giây, tương đương khoảng 3,2 từ/giây. Giữ cùng một giọng tiếng Việt tự nhiên, THU HÚT NGƯỜI XEM, CÓ NHẤN NHÁ RÕ RÀNG ở các từ khóa công dụng/cảm giác/lợi ích, ngắt nghỉ đúng nhịp và giàu năng lượng (tuyệt đối không đọc đều đều, không giọng robot, không nhạc lấn lời). Nhân vật phải nói ĐÚNG NGUYÊN VĂN từng câu thoại đã được rút gọn trong kịch bản, không tự thêm câu, không đổi từ và không nói chồng cảnh. Khẩu hình đồng bộ tự nhiên với từng âm tiết khi nhân vật xuất hiện nói trực tiếp; không che môi bằng sản phẩm hoặc bàn tay. Nếu một câu vượt ngân sách cảnh, phải rút gọn câu trước khi tạo nhưng vẫn giữ tên sản phẩm, công dụng, cách dùng, lợi ích và CTA; tuyệt đối không bỏ ngẫu nhiên phần giữa hoặc kết câu.\n\n` +
      `[KHÓA GIẢI PHẪU VÀ DIỄN XUẤT]\nNhân vật có đúng hai tay, hai bàn tay và mười ngón; không sinh thêm tay, ngón hoặc khuôn mặt. Nhân vật vừa nói vừa cầm, chỉ hoặc thao tác sản phẩm hợp lý; chuyển động rõ ràng, không đứng im như ảnh, không chỉ zoom/pan trên ảnh tĩnh. Không đưa ra công dụng, thông số hoặc cam kết không có bằng chứng từ ảnh và ý tưởng người dùng.\n\n` +
      `[KỊCH BẢN ĐÃ DUYỆT — THỰC HIỆN ĐÚNG]\nThể loại: ${blueprint.label}\nĐịnh hướng hình ảnh riêng: ${blueprint.museStyleDirective}\nTiêu đề: ${script.title}\nÝ tưởng: ${script.concept}\nPhong cách giọng: ${script.voiceDirection}\n\n${sceneLines}\n\n` +
      `[ĐẦU RA BẮT BUỘC]\nTạo đủ ${script.scenes.length} phân cảnh rồi ghép thành MỘT MP4 hoàn chỉnh đúng ${duration} giây. Giữ nhân vật, bối cảnh sáng sủa, hình dáng và chi tiết sản phẩm, giọng nói và âm lượng nhất quán. Không trả về ảnh tĩnh, kế hoạch, caption hay lời giải thích; chỉ đính kèm video MP4 phát được.`;
  }

  const sceneLines = script.scenes.map((scene, index) =>
    `Cảnh ${index + 1} (${scene.start}-${scene.end}s): ${scene.purpose}. Hình ảnh: ${scene.visual}. Hành động: ${scene.action}. Góc máy: ${scene.camera}.`
  ).join("\n");
  return `Hãy làm cho tôi một video mới dài đúng ${duration} giây, khổ dọc 9:16, quay cảnh người dùng trực tiếp trải nghiệm và sử dụng chính sản phẩm trong ảnh đính kèm (thể loại: ${blueprint.label}), KHÔNG có lời nói giới thiệu hay thoại bán hàng.\n\n` +
    `Phong cách & ánh sáng: ${blueprint.museStyleDirective} Quay trong không gian sáng sủa, đủ sáng tự nhiên hoặc ánh sáng studio trong trẻo để thấy rõ từng chi tiết sản phẩm, tránh cảnh tối hay ngược sáng.\n` +
    `Nhân vật: Nếu có ảnh nhân vật đính kèm thì giữ nguyên khuôn mặt, tóc, vóc dáng người đó xuyên suốt; nếu không có ảnh nhân vật riêng, hãy dùng người Châu Á / Việt Nam tự nhiên, tóc tối màu, ăn mặc đời thường gọn gàng, đúng 2 bàn tay tự nhiên.\n` +
    `Giữ nguyên sản phẩm & không bịa chi tiết: Giữ chính xác 100% hình dáng 3D, tỷ lệ dài–rộng–cao, số lượng, màu sắc, chất liệu, logo và chữ nhãn từ ảnh sản phẩm gốc. ` +
    (script.visibleParts ? `Chỉ tái hiện đúng các bộ phận thật nhìn thấy trong ảnh (${script.visibleParts}). ` : "") +
    `Tuyệt đối không nhân đôi sản phẩm, không thêm đồ vật phụ cùng loại hay bịa thêm chi tiết lạ; không xoay sang mặt sau khuất nếu ảnh không chụp (giữ hướng mặt chính hoặc nghiêng tối đa 25–35 độ). Làm đúng thứ tự sử dụng tự nhiên từ đầu đến cuối (chén/đĩa/đồ đựng ban đầu rỗng trước khi cho đồ/rót vào; nếu phần nào không rõ cách dùng thì chỉ quay xung quanh sản phẩm). Sản phẩm phải xuất hiện rõ nét ở tiền cảnh trong 90–100% thời lượng video, xen kẽ nhiều góc quay cận đặc tả sản phẩm.\n` +
    (script.realUsageProtocol ? `Cách dùng thực tế: Làm đúng quy trình ngoài đời (${script.realUsageProtocol}), lấy lượng vừa đủ và thao tác đúng công năng thật, không làm biến dạng sản phẩm khi cầm.\n` : "") +
    `\nKịch bản "${script.title}" (${script.concept}) gồm ${script.scenes.length} cảnh nối tiếp nhau với góc máy thay đổi rõ rệt qua từng cảnh:\n${sceneLines}\n\n` +
      `Vì mỗi clip đơn thường chỉ dài 5–10 giây, hãy tự tạo đủ ${script.scenes.length} phân cảnh nối tiếp nhau trong cùng một lượt này (không dùng ảnh tĩnh zoom/pan), kiểm tra khớp 100% với ảnh sản phẩm gốc rồi dùng ffmpeg ghép lại thành đúng một file video MP4 hoàn chỉnh dài ${duration} giây nhé.` +
      (factoryTableRule ? `\n\n${factoryTableRule}` : "");
}

function validateScript(raw = {}, options = {}) {
  const duration = Math.max(10, Math.min(60, Number(options.duration) || 20));
  const sceneCount = Math.max(2, Math.min(12, Number(options.sceneCount) || 6));
  const template = String(options.template || raw.template || "auto").trim() || "auto";
  const inputScenes = Array.isArray(raw.scenes) ? raw.scenes.slice(0, sceneCount) : [];
  while (inputScenes.length < sceneCount) inputScenes.push({});
  const script = {
    template,
    productName: String(raw.productName || "Sản phẩm trong ảnh").trim().slice(0, 100),
    productCategory: String(raw.productCategory || "").trim().slice(0, 100),
    selectedFormat: String(raw.selectedFormat || "").trim().slice(0, 120),
    visibleParts: String(raw.visibleParts || "").trim().slice(0, 300),
    realUsageProtocol: String(raw.realUsageProtocol || "").trim().slice(0, 400),
    title: String(raw.title || "Video trải nghiệm sử dụng sản phẩm").trim().slice(0, 120),
    concept: String(raw.concept || "Người dùng trực tiếp trải nghiệm và sử dụng sản phẩm tự nhiên, không lời giới thiệu").trim().slice(0, 500),
    voiceDirection: String(raw.voiceDirection || "Không lời thoại giới thiệu").trim().slice(0, 300),
    scenes: inputScenes.map((scene, index) => normalizeScene(scene, index, duration, sceneCount))
  };
  if (template === "factory_table" || template === "factory_review") {
    const factoryFallback = [
      "Đang có mặt tại xưởng để xem đúng mẫu sản phẩm này.",
      `Đây là ${String(script.productName || "mẫu sản phẩm trong ảnh")}, mình đang cầm và kiểm tra trực tiếp.`,
      "Mình chỉ giới thiệu những chi tiết và công dụng đã được cung cấp, không thêm thông tin ngoài thực tế.",
      "Bạn hãy xem kỹ mẫu sản phẩm và chọn theo nhu cầu của mình nhé."
    ];
    const perSceneBudget = Math.max(8, Math.ceil(Math.max(24, Math.floor(duration * 4.0)) / sceneCount));
    script.scenes.forEach((scene, index) => {
      if (!scene.dialogue.trim()) scene.dialogue = factoryFallback[Math.min(index, factoryFallback.length - 1)];
      scene.dialogue = fitFactoryDialogue(scene.dialogue, perSceneBudget);
    });
    script.voiceDirection = script.voiceDirection === "Không lời thoại giới thiệu" ? "Một người dẫn nói tiếng Việt trực tiếp, rõ chữ, đồng bộ khẩu hình" : script.voiceDirection;
  }
  script.fullDialogue = script.scenes.map(scene => scene.dialogue).filter(Boolean).join(" ");
  script.musePrompt = buildMuseTalkingPrompt(script, { duration, template });
  return script;
}

const CREATIVE_ANGLES = [
  "Mở đầu bằng một tình huống đời thường ai cũng từng gặp, nhịp cắt nhanh dứt khoát và kết thúc bằng cảm giác cực kỳ thỏa mãn.",
  "Mở đầu bằng cú cận cảnh thị giác bắt mắt (visual hook), xen kẽ nhịp chuyển động tay mượt mà và hiệu ứng trước–sau rõ rệt.",
  "Kể chuyện bằng hình ảnh theo góc nhìn người dùng thật ở nhà: từ lúc đang loay hoay đến lúc giải quyết gọn gàng nhờ sản phẩm.",
  "Tập trung vào nhịp ASMR hình ảnh & ánh sáng trong trẻo cao cấp, tôn từng đường nét sản phẩm và khoảnh khắc sử dụng đã mắt.",
  "Dựng theo tiết tấu năng động, linh hoạt nhiều không gian hoặc góc máy đối lập để giữ mắt người xem từ giây đầu đến giây cuối.",
  "Mở đầu bằng góc POV ngôi thứ nhất: bàn tay trực tiếp cầm và đưa sản phẩm vào khung hình đầy chủ động.",
  "Mở đầu bằng chuyển động đặt sản phẩm xuống mặt bàn sạch sáng kèm cú lia máy cận chất liệu rồi mới chuyển sang thao tác dùng.",
  "Nhịp kể đối chiếu trực diện: 2 giây đầu cho thấy bề mặt/không gian chưa gọn, ngay sau đó sản phẩm xuất hiện xử lý gọn đẹp.",
  "Mở đầu bằng góc cao (top-down) bao quát toàn bộ sản phẩm rồi hạ máy nhanh xuống ngang tầm mắt để thao tác.",
  "Nhấn mạnh cảm giác cầm nắm chắc tay và chi tiết hoàn thiện (nắp, viền, bề mặt) ở 3 giây đầu trước khi trình diễn công năng.",
  "Tạo nhịp tò mò 0–3s: quay lướt một góc chi tiết đặc trưng của sản phẩm rồi mở rộng khung hình hé lộ trọn vẹn công dụng.",
  "Phong cách tối giản kiểu studio tại gia: phông nền sáng thoáng, mỗi cảnh là một động tác dứt khoát khoe rõ điểm mạnh nhất."
];

const GENERAL_HOOKS = [
  "Cận cảnh chi tiết bề mặt/kiểu dáng nổi bật nhất của sản phẩm ngay giây đầu tiên dưới ánh sáng tự nhiên.",
  "Bàn tay đưa sản phẩm từ ngoài khung hình tiến thẳng về phía camera để thu hút ánh nhìn ngay lập tức.",
  "Đặt sản phẩm dứt khoát lên mặt bàn sáng sạch, tạo điểm nhấn thị giác rõ nét trước khi bắt đầu thao tác.",
  "Góc quay POV từ mắt người dùng: vừa cầm sản phẩm lên đã thấy rõ độ hoàn thiện và kích thước thật.",
  "Khởi đầu bằng vấn đề nhỏ thường gặp trong nhà, rồi đưa ngay sản phẩm vào đúng vị trí giải quyết.",
  "Quay chậm 2 giây đầu xoay nhẹ sản phẩm khoảng 25–30 độ để khoe trọn phom dáng và chất liệu.",
  "Góc máy từ trên cao nhìn xuống (top-down) thấy toàn bộ sản phẩm nổi bật giữa không gian gọn gàng.",
  "Mở bằng động tác tay chạm/mở nhẹ phần nắp hoặc bộ phận chính của sản phẩm một cách mượt mà.",
  "Cảnh toàn sáng sủa trong phòng khách/bếp/bàn làm việc, sản phẩm nằm ngay tiền cảnh nổi bật hơn mọi thứ xung quanh.",
  "Cú chuyển máy mượt từ chi tiết chất liệu (macro) lùi ra trung cảnh thấy trọn vẹn sản phẩm đang sẵn sàng sử dụng.",
  "Đặt sản phẩm cạnh bối cảnh sử dụng thực tế ngay từ giây 0–3s để người xem hiểu ngay công năng chỉ trong 1 cái nhìn.",
  "Nhịp mở nhanh: tay nhấc sản phẩm lên khỏi khay/bàn và chuẩn bị thao tác ngay lập tức."
];

const FACTORY_REVIEW_HOOKS = [
  "Đang đứng ngay tại xưởng để xem sản phẩm này được hoàn thiện ra sao.",
  "Bạn có bao giờ tò mò sản phẩm này đi qua những công đoạn nào chưa?",
  "Hôm nay mình kiểm tra trực tiếp mẫu sản phẩm đang chạy trên dây chuyền.",
  "Nhìn từ trong xưởng mới thấy chi tiết này của sản phẩm đáng chú ý.",
  "Một ngày ở xưởng bắt đầu bằng việc kiểm tra đúng mẫu sản phẩm này.",
  "Đây là góc nhìn thực tế bên trong nơi sản phẩm được đóng gói.",
  "Mình sẽ cầm mẫu này lên và chỉ cho bạn điểm khác biệt dễ thấy nhất.",
  "Không nói lý thuyết, hôm nay mình xem và thử chính sản phẩm tại xưởng.",
  "Từ dây chuyền đến tay người dùng, đây là sản phẩm mình đang kiểm tra.",
  "Nếu bạn đang cân nhắc sản phẩm này, hãy xem cận cảnh mẫu thật trước.",
  "Đứng ngay bàn kiểm hàng tại xưởng, mình soi kỹ từng góc của mẫu này cho bạn xem.",
  "Nhiều bạn hỏi mẫu này bên ngoài trông thế nào, hôm nay mình quay trực tiếp tại xưởng luôn.",
  "Cận cảnh lô hàng vừa ra khỏi chuyền — cùng mình kiểm tra độ hoàn thiện thực tế nhé.",
  "Trước khi đóng gói gửi đi, tụi mình luôn cầm tận tay kiểm tra đúng mẫu sản phẩm này."
];

function buildAdScriptPromptSpec({ productImage, characterImage, template, idea, style, duration, sceneCount, productInfo, batchSeed = 0, batchIndex = 0, avoidHooks = [] }) {
  const blueprint = getTemplateBlueprint(template);
  const seed = Number.isFinite(Number(batchSeed)) && Number(batchSeed) > 0 ? Number(batchSeed) : Math.floor(Math.random() * 1000);
  const idx = Math.max(0, Number(batchIndex) || 0);
  const creativeAngle = CREATIVE_ANGLES[(seed + idx * 5) % CREATIVE_ANGLES.length];
  const hookPool = template === "factory_review" ? FACTORY_REVIEW_HOOKS : GENERAL_HOOKS;
  const avoidSet = new Set((Array.isArray(avoidHooks) ? avoidHooks : []).map(h => String(h || "").trim().toLowerCase()).filter(Boolean));
  const availableHooks = hookPool.filter(h => !avoidSet.has(h.toLowerCase()));
  const selectedHookPool = availableHooks.length ? availableHooks : hookPool;
  const selectedHook = selectedHookPool[(seed + idx * 3) % selectedHookPool.length];
  const avoidBlock = avoidSet.size
    ? `\nCÁC HOOK / CẢNH MỞ ĐẦU ĐÃ DÙNG Ở VIDEO KHÁC TRONG CÙNG LOẠT (BẮT BUỘC TRÁNH TRÙNG LẶP Ý & CÂU CHỮ):\n- ${Array.from(avoidSet).slice(-8).join("\n- ")}`
    : "";
  const productFacts = productInfo ? `\nHỒ SƠ TỪ LINK SẢN PHẨM (tham khảo công dụng):\nTên: ${productInfo.title || ""}\nMô tả/công dụng: ${productInfo.description || ""}\nLƯU Ý QUAN TRỌNG: Tên sản phẩm trên sàn TMĐT thường chứa từ khóa SEO thừa hoặc ghép tên sản phẩm khác; hãy ưu tiên 100% HÌNH DÁNG, MÀU SẮC, CHẤT LIỆU, SỐ LƯỢNG VÀ CHI TIẾT THẬT TRONG ẢNH ĐÍNH KÈM để mô tả và khóa ngoại hình sản phẩm, chỉ lấy công dụng đúng với vật thể trong ảnh.` : "";
  const userPrompt = `${productFacts}\nLoại kịch bản người dùng chọn: ${blueprint.label}\nChỉ đạo riêng cho loại kịch bản này: ${blueprint.geminiDirective}\nGợi ý nhịp kể chuyện sáng tạo lần này (video #${idx + 1}): ${creativeAngle}\nHook ưu tiên cho video #${idx + 1}: ${selectedHook}${avoidBlock}\nTUYỆT ĐỐI KHÔNG lặp hook, góc mở đầu hoặc câu thoại mở màn của các video trước trong cùng loạt; phải tạo điểm mở đầu mới mẻ, đa dạng.\nÝ tưởng bổ sung: ${idea || blueprint.geminiDirective}\nPhong cách: ${style}\nThời lượng: ${duration} giây\nSố cảnh: ${sceneCount}`;
  const totalTargetWords = Math.max(24, Math.floor(Number(duration || 20) * 3.8));
  const perSceneWords = Math.max(7, Math.ceil(totalTargetWords / Math.max(2, Number(sceneCount || 4))));
  const isFactoryTemplate = template === "factory_table" || template === "factory_review";
  const dialogueDirective = isFactoryTemplate
    ? `- ĐÂY LÀ KỊCH BẢN CÓ NGƯỜI DẪN NÓI TẠI XƯỞNG: dialogue phải là lời thoại tiếng Việt tự nhiên, thu hút, có nhấn nhá vào điểm nổi bật và BẮT BUỘC ĐỌC HẾT. Dành khoảng ${totalTargetWords} từ cho toàn video (mỗi cảnh khoảng ${perSceneWords} từ). Bắt buộc đủ 4 ý theo thứ tự: hook, tên/đặc điểm nhìn thấy, công dụng/cách dùng có căn cứ, CTA mềm. Tuyệt đối không bịa ngoài các công dụng được cung cấp hoặc nhìn thấy trong ảnh, không bịa giá, giảm giá, chứng nhận, xuất xứ, tồn kho hay cam kết y tế. voiceDirection ghi rõ phong cách giọng truyền cảm, nhấn nhá tự nhiên, ngắt nghỉ thu hút người xem. visual/action phải mô tả người dẫn đứng sau bàn trong xưởng và sản phẩm trên bàn, có chuyển động thật.`
    : `- ĐÂY LÀ KỊCH BẢN CÓ NHÂN VẬT NÓI / LỒNG TIẾNG GIỚI THIỆU SẢN PHẨM ĐÚNG THỂ LOẠI "${blueprint.label}": MỌI cảnh phải có dialogue là lời thoại/voiceover tiếng Việt tự nhiên, cuốn hút, đúng bối cảnh của thể loại "${blueprint.label}" (ví dụ mở hộp, trước–sau, góc làm việc, gia đình, du lịch...; TUYỆT ĐỐI KHÔNG nói "đang có mặt tại xưởng" hay bịa bối cảnh xưởng sản xuất). Tổng lời thoại khoảng ${totalTargetWords} từ (mỗi cảnh khoảng ${perSceneWords} từ), mở đầu bằng hook gợi tò mò/đúng tình huống, giới thiệu tên & điểm nổi bật nhìn thấy, công dụng/cách dùng thực tế và CTA mềm tự nhiên. voiceDirection BẮT BUỘC mô tả giọng nói tiếng Việt thu hút, truyền cảm, có nhấn nhá rõ ràng ở các từ khóa công dụng và lợi ích, không đọc đều đều. Không bịa giá, giảm giá, chứng nhận hay công dụng ngoài ảnh/hồ sơ sản phẩm.`;
  let systemPrompt = `Bạn là đạo diễn video ngắn TikTok/Reels chuyên nghiệp, giỏi kể chuyện bằng hình ảnh (visual storytelling) CHÂN THỰC, HỢP LÝ và KHÔNG BỊA ĐẶT.\n\n1. NHẬN DIỆN ĐÚNG NGÀNH HÀNG & GHÉP ĐÚNG KỊCH BẢN (productCategory + selectedFormat):\n   - Nhìn kỹ ẢNH 1, đọc chữ trên nhãn (nếu có), xác định chính xác sản phẩm thuộc ngành hàng nào.\n   - Nếu người dùng chọn "Tự chọn tối ưu theo sản phẩm", hãy tự chọn 1 format kịch bản ĐẮT GIÁ NHẤT với đúng ngành hàng đó và ghi vào productCategory, selectedFormat.\n   - Ghi trong visibleParts ĐÚNG những bộ phận nhìn thấy trên ảnh (KHÔNG bịa thêm nút bấm, nắp phụ, dây, khóa kéo hay chữ lạ).\n   - Ghi trong realUsageProtocol quy trình sử dụng thật ĐÚNG TÁC DỤNG, ĐÚNG THAO TÁC, ĐÚNG TRÌNH TỰ NHÂN QUẢ ngoài đời (không thêm câu chuyện vòng vo hay cảnh vớ vẩn):\n     * KHÓA ĐÚNG SỐ LƯỢNG & TRẠNG THÁI TRƯỚC–SAU: Giữ đúng số lượng sản phẩm như ảnh (tuyệt đối KHÔNG nhân đôi sản phẩm chính, KHÔNG bịa thêm đồ vật cùng loại như ấm phụ, chai phụ). Trạng thái đầu–cuối phải hợp logic: ví dụ bộ ấm chén (1 ấm + 6 chén) thì chén ban đầu phải RỖNG → cho trà vào đúng trong ẤM (không cho vào chén, không dùng nắp ấm làm thìa) → hãm trà → mới rót từ ấm ra CHÉN rỗng; chai tẩy rửa thì bề mặt bẩn → xịt lượng vừa đủ → chà cọ → xả sạch; đĩa/khay thì đĩa rỗng → xếp trái cây/bánh lên → thưởng thức.\n     * NẾU KHÔNG BIẾT RÕ HOẶC KHÔNG CHẮC SẢN PHẨM DÙNG NHƯ THẾ NÀO: TUYỆT ĐỐI KHÔNG BỊA THAO TÁC SỬ DỤNG! Chỉ viết các cảnh QUAY XUNG QUANH SẢN PHẨM (camera lướt mượt quanh sản phẩm, quay cận cảnh chất liệu/mặt trước, góc nghiêng 20–35 độ, đặt sản phẩm gọn gàng trong không gian sáng sủa đẹp mắt).\n\n2. KỊCH BẢN CHÂN THỰC, ĐÚNG TÁC DỤNG (MỖI CẢNH CHỈ 1 ĐỘNG TÁC RÕ RÀNG — KHÔNG CẢNH VỚ VẨN):\n   - Không nhồi nhét tình huống vòng vo hay quá nhiều động tác lỉnh kỉnh gây rối hình.\n   - Nếu rõ tác dụng: Cảnh đầu đặt/hiển thị sản phẩm sáng sủa → Các cảnh giữa thao tác đúng công năng & đúng liều lượng thật trên chính sản phẩm đó → Cảnh cuối quay cận kết quả & sản phẩm hoàn chỉnh.\n   - Nếu không chắc tác dụng: Toàn bộ các cảnh chỉ quay xung quanh sản phẩm từ nhiều góc (toàn cảnh bàn/kệ → trung cảnh → cận cảnh chi tiết/chất liệu → góc nghiêng 3/4 → góc trên xuống), giữ nguyên 100% hình dáng gốc.\n\n3. ÁNH SÁNG SÁNG SỦA, NHÂN VẬT CHÂU Á & ĐA DẠNG GÓC MÁY:\n   - Không gian quay luôn SÁNG SỦA, sạch đẹp, trong trẻo. Nhân vật là người Châu Á / người Việt Nam (hoặc giữ nguyên Ảnh 2 nếu có).\n   - Sản phẩm xuất hiện nổi bật ở tiền cảnh/trung tâm trong mọi cảnh, xen kẽ ít nhất 2–3 cảnh đặc tả riêng sản phẩm.\n   - Mỗi cảnh dùng góc máy khác hẳn cảnh liền trước (POV, macro cận tay, trung cảnh, toàn cảnh, nghiêng 3/4).\n   - KHÔNG lời nói giới thiệu, KHÔNG lời thoại bán hàng: dialogue luôn để "", voiceDirection ghi "Không lời thoại giới thiệu".\nChỉ trả JSON theo schema.`;
  systemPrompt = systemPrompt.replace(
    /- KHÔNG lời nói giới thiệu, KHÔNG lời thoại bán hàng: dialogue luôn để "", voiceDirection ghi "Không lời thoại giới thiệu"\./,
    dialogueDirective
  );
  return { systemPrompt, userPrompt, product: imagePart(productImage), character: imagePart(characterImage) };
}

function callGemini({ apiKey, model, productImage, characterImage, template, idea, style, duration, sceneCount, productInfo, batchSeed = 0, batchIndex = 0, avoidHooks = [] }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const { systemPrompt, userPrompt, product, character } = buildAdScriptPromptSpec({
    productImage, characterImage, template, idea, style, duration, sceneCount, productInfo, batchSeed, batchIndex, avoidHooks
  });
  const parts = [];
  if (product) parts.push({ text: "ẢNH 1 — SẢN PHẨM:" }, product);
  if (character) parts.push({ text: "ẢNH 2 — NHÂN VẬT SỬ DỤNG SẢN PHẨM:" }, character);
  parts.push({ text: userPrompt });

  const body = {
    contents: [{ role: "user", parts }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        required: ["productName", "productCategory", "selectedFormat", "visibleParts", "realUsageProtocol", "title", "concept", "voiceDirection", "scenes"],
        properties: {
          productName: { type: "STRING" },
          productCategory: { type: "STRING" },
          selectedFormat: { type: "STRING" },
          visibleParts: { type: "STRING" },
          realUsageProtocol: { type: "STRING" },
          title: { type: "STRING" },
          concept: { type: "STRING" },
          voiceDirection: { type: "STRING" },
          scenes: { type: "ARRAY", items: { type: "OBJECT", required: ["purpose", "visual", "action", "camera", "dialogue"], properties: { purpose: { type: "STRING" }, visual: { type: "STRING" }, action: { type: "STRING" }, camera: { type: "STRING" }, dialogue: { type: "STRING" } } } }
        }
      },
      temperature: 0.9
    }
  };
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: "POST", headers: { "Content-Type": "application/json" } }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on("end", () => {
        const data = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode !== 200) {
          const err = new Error(`Gemini HTTP ${res.statusCode}: ${data.slice(0, 500)}`);
          err.statusCode = res.statusCode;
          return reject(err);
        }
        try {
          const payload = JSON.parse(data);
          const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) throw new Error("Gemini không trả nội dung kịch bản");
          resolve(JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
        } catch (error) { reject(new Error(`Không đọc được kịch bản Gemini: ${error.message}`)); }
      });
    });
    req.on("error", reject);
    req.setTimeout(35000, () => req.destroy(new Error("Gemini viết kịch bản quá 35 giây")));
    req.write(JSON.stringify(body));
    req.end();
  });
}

function isRetryableGeminiError(error) {
  const status = Number(error?.statusCode || 0);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  const msg = String(error?.message || error || "").toLowerCase();
  return /503|429|unavailable|high demand|overloaded|quá 35 giây|quá 45 giây|timeout|econnreset|socket hang up|etimedout/i.test(msg);
}

async function generateAdScriptWithMuse(options = {}) {
  const { muse, productImage, characterImage } = options;
  if (!muse || typeof muse.askTextWithImages !== "function") {
    throw new Error("Muse chưa sẵn sàng để viết kịch bản dự phòng.");
  }
  const { systemPrompt, userPrompt } = buildAdScriptPromptSpec(options);
  const fileItems = [];
  if (productImage && fs.existsSync(productImage)) {
    fileItems.push({ filePath: productImage, path: productImage, name: path.basename(productImage) });
  }
  if (characterImage && fs.existsSync(characterImage)) {
    fileItems.push({ filePath: characterImage, path: characterImage, name: path.basename(characterImage) });
  }
  const marker = "--- TRẢ LỜI JSON KỊCH BẢN ---";
  const prompt = [
    "CHỈ TRẢ LỜI BẰNG TEXT JSON, TUYỆT ĐỐI KHÔNG TẠO ẢNH HAY TẠO VIDEO.",
    systemPrompt,
    userPrompt,
    "Trả về đúng 1 JSON object có các khóa: productName, productCategory, selectedFormat, visibleParts, realUsageProtocol, title, concept, voiceDirection, scenes (mảng các object gồm purpose, visual, action, camera, dialogue).",
    marker
  ].join("\n\n");
  const replyText = await muse.askTextWithImages(prompt, fileItems, { marker, timeoutMs: 75000, silent: true });
  const cleaned = String(replyText || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const jsonText = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const raw = JSON.parse(jsonText);
  return { ...validateScript(raw, options), provider: "muse:chat" };
}

async function generateAdScript(options = {}) {
  if (!options.apiKey) {
    if (options.muse) return generateAdScriptWithMuse(options);
    throw new Error("Chưa có Gemini API key");
  }
  const models = Array.from(new Set([
    options.model || "gemini-3.5-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash"
  ]));
  let lastError;
  for (const model of models) {
    try {
      const raw = await callGemini({ ...options, model });
      return { ...validateScript(raw, options), provider: `gemini:${model}` };
    } catch (error) {
      lastError = error;
      if (!isRetryableGeminiError(error) && !/HTTP 404|not found/i.test(String(error?.message || ""))) {
        throw error;
      }
    }
  }
  const errMsg = String(lastError?.message || "");
  if (options.muse && (isRetryableGeminiError(lastError) || /HTTP 404|not found|quota|exceeded/i.test(errMsg))) {
    return generateAdScriptWithMuse(options);
  }
  if (Number(lastError?.statusCode) === 503 || /503|high demand|unavailable/i.test(errMsg)) {
    throw new Error(`Máy chủ Gemini đang quá tải tạm thời (503). Đã tự động thử lại nhiều model nhưng chưa phản hồi — bạn hãy bấm Viết kịch bản lại cho dòng lỗi này nhé. (${lastError.message})`);
  }
  throw lastError || new Error("Không tạo được kịch bản quảng cáo");
}

module.exports = { TEMPLATE_BLUEPRINTS, validateScript, buildMuseTalkingPrompt, generateAdScript, generateAdScriptWithMuse };
