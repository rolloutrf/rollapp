import Foundation

struct NativeIdentityOption: Identifiable {
    let id: String
    let label: String
    let description: String
}

struct NativeIdentityGroup: Identifiable {
    let id: String
    let label: String
    let options: [NativeIdentityOption]
}

enum NativeIdentityCatalog {
    static let values: [NativeIdentityGroup] = [
        .init(id: "self", label: "Я и внутренний мир", options: [
            .init(id: "acceptance", label: "Принятие другими", description: "Быть принятым таким, какой я есть."),
            .init(id: "accuracy", label: "Точность", description: "Быть точным в своих мнениях и убеждениях."),
            .init(id: "autonomy", label: "Автономность", description: "Самостоятельно определять свою жизнь."),
            .init(id: "genuineness", label: "Подлинность", description: "Действовать в согласии с тем, кто я есть."),
            .init(id: "gods-will", label: "Воля Бога", description: "Искать и исполнять волю Бога."),
            .init(id: "honesty", label: "Честность", description: "Быть честным и говорить правду."),
            .init(id: "hope", label: "Надежда", description: "Сохранять позитивный и оптимистичный взгляд."),
            .init(id: "humility", label: "Смирение", description: "Быть скромным и непритязательным."),
            .init(id: "inner-peace", label: "Внутренний покой", description: "Ощущать душевное спокойствие."),
            .init(id: "mindfulness", label: "Осознанность", description: "Жить внимательно к настоящему моменту."),
            .init(id: "moderation", label: "Умеренность", description: "Избегать излишеств и находить середину."),
            .init(id: "purpose", label: "Предназначение", description: "Иметь смысл и направление в жизни."),
            .init(id: "rationality", label: "Рациональность", description: "Руководствоваться разумом и логикой."),
            .init(id: "realism", label: "Реализм", description: "Видеть ситуацию и действовать практично."),
            .init(id: "self-acceptance", label: "Самопринятие", description: "Принимать себя таким, какой я есть."),
            .init(id: "self-control", label: "Самоконтроль", description: "Управлять собственными действиями."),
            .init(id: "self-esteem", label: "Самоуважение", description: "Хорошо относиться к себе."),
            .init(id: "self-knowledge", label: "Самопознание", description: "Глубоко и честно понимать себя."),
            .init(id: "simplicity", label: "Простота", description: "Жить просто, без лишних потребностей."),
            .init(id: "solitude", label: "Уединение", description: "Иметь время и пространство наедине с собой."),
            .init(id: "spirituality", label: "Духовность", description: "Расти и развиваться духовно."),
            .init(id: "virtue", label: "Добродетель", description: "Жить нравственно и достойно.")
        ]),
        .init(id: "growth", label: "Развитие и достижения", options: [
            .init(id: "achievement", label: "Достижения", description: "Добиваться значимых результатов."),
            .init(id: "challenge", label: "Вызов", description: "Браться за сложные задачи и проблемы."),
            .init(id: "creativity", label: "Творчество", description: "Создавать новые и оригинальные идеи."),
            .init(id: "duty", label: "Долг", description: "Исполнять свои обязанности."),
            .init(id: "growth", label: "Развитие", description: "Продолжать меняться и расти."),
            .init(id: "industry", label: "Трудолюбие", description: "Работать усердно и качественно."),
            .init(id: "knowledge", label: "Знания", description: "Учиться и создавать ценные знания."),
            .init(id: "mastery", label: "Мастерство", description: "Быть компетентным в повседневных делах."),
            .init(id: "responsibility", label: "Ответственность", description: "Принимать и выполнять ответственные решения.")
        ]),
        .init(id: "freedom", label: "Свобода и впечатления", options: [
            .init(id: "adventure", label: "Приключения", description: "Получать новый и захватывающий опыт."),
            .init(id: "change", label: "Перемены", description: "Жить жизнью, полной изменений и разнообразия."),
            .init(id: "excitement", label: "Яркие впечатления", description: "Испытывать сильные эмоции и стимулы."),
            .init(id: "flexibility", label: "Гибкость", description: "Легко приспосабливаться к новым обстоятельствам."),
            .init(id: "independence", label: "Независимость", description: "Не зависеть от других."),
            .init(id: "non-conformity", label: "Нонконформизм", description: "Ставить под вопрос нормы и авторитеты."),
            .init(id: "openness", label: "Открытость", description: "Быть открытым новому опыту, идеям и вариантам."),
            .init(id: "passion", label: "Страсть", description: "Глубоко чувствовать идеи, занятия и отношения."),
            .init(id: "pleasure", label: "Удовольствие", description: "Получать приятные ощущения."),
            .init(id: "risk", label: "Риск", description: "Рисковать и использовать возможности."),
            .init(id: "fun", label: "Веселье", description: "Играть, смеяться и получать удовольствие.")
        ]),
        .init(id: "relationships", label: "Отношения и забота", options: [
            .init(id: "caring", label: "Забота", description: "Заботиться о других людях."),
            .init(id: "commitment", label: "Обязательства", description: "Брать на себя длительные и значимые обязательства."),
            .init(id: "compassion", label: "Сострадание", description: "Чувствовать участие и действовать ради других."),
            .init(id: "cooperation", label: "Сотрудничество", description: "Работать вместе с другими."),
            .init(id: "courtesy", label: "Вежливость", description: "Быть внимательным и вежливым с людьми."),
            .init(id: "dependability", label: "Надёжность", description: "Быть человеком, на которого можно положиться."),
            .init(id: "faithfulness", label: "Верность", description: "Быть преданным и честным в отношениях."),
            .init(id: "family", label: "Семья", description: "Иметь счастливую и любящую семью."),
            .init(id: "forgiveness", label: "Прощение", description: "Уметь прощать других."),
            .init(id: "friendship", label: "Дружба", description: "Иметь близких и поддерживающих друзей."),
            .init(id: "generosity", label: "Щедрость", description: "Делиться с другими тем, что у меня есть."),
            .init(id: "helpfulness", label: "Помощь другим", description: "Быть полезным другим людям."),
            .init(id: "intimacy", label: "Близость", description: "Делиться с другими самыми личными переживаниями."),
            .init(id: "loved", label: "Быть любимым", description: "Получать любовь от близких людей."),
            .init(id: "loving", label: "Любовь к другим", description: "Дарить любовь другим людям."),
            .init(id: "monogamy", label: "Моногамия", description: "Иметь одни близкие и любящие отношения."),
            .init(id: "nurturance", label: "Поддержка и развитие других", description: "Заботиться о людях и помогать им расти."),
            .init(id: "romance", label: "Романтика", description: "Иметь яркую и волнующую любовь."),
            .init(id: "service", label: "Служение", description: "Служить и приносить пользу другим."),
            .init(id: "sexuality", label: "Сексуальность", description: "Иметь активную и удовлетворяющую сексуальную жизнь."),
            .init(id: "tolerance", label: "Толерантность", description: "Принимать и уважать тех, кто отличается от меня.")
        ]),
        .init(id: "wellbeing", label: "Образ жизни и благополучие", options: [
            .init(id: "attractiveness", label: "Привлекательность", description: "Быть физически привлекательным."),
            .init(id: "beauty", label: "Красота", description: "Замечать и ценить красоту вокруг."),
            .init(id: "comfort", label: "Комфорт", description: "Жить приятной и удобной жизнью."),
            .init(id: "ecology", label: "Экология", description: "Жить в гармонии с окружающей средой."),
            .init(id: "fitness", label: "Физическая форма", description: "Быть физически подготовленным и сильным."),
            .init(id: "health", label: "Здоровье", description: "Быть физически здоровым."),
            .init(id: "humor", label: "Юмор", description: "Видеть смешную сторону себя и мира."),
            .init(id: "leisure", label: "Досуг", description: "Находить время для отдыха и удовольствия."),
            .init(id: "order", label: "Порядок", description: "Жить организованной и упорядоченной жизнью."),
            .init(id: "safety", label: "Безопасность", description: "Чувствовать себя защищённым."),
            .init(id: "stability", label: "Стабильность", description: "Иметь достаточно постоянную жизнь.")
        ]),
        .init(id: "society", label: "Влияние и общество", options: [
            .init(id: "authority", label: "Авторитет", description: "Руководить другими и отвечать за них."),
            .init(id: "contribution", label: "Вклад", description: "Оставить значимый след в мире."),
            .init(id: "fame", label: "Известность", description: "Быть известным и признанным."),
            .init(id: "justice", label: "Справедливость", description: "Продвигать равное и справедливое отношение ко всем."),
            .init(id: "popularity", label: "Популярность", description: "Нравиться многим людям."),
            .init(id: "power", label: "Власть", description: "Иметь контроль над другими."),
            .init(id: "tradition", label: "Традиции", description: "Следовать уважаемым образцам прошлого."),
            .init(id: "wealth", label: "Богатство", description: "Иметь много денег."),
            .init(id: "world-peace", label: "Мир во всём мире", description: "Способствовать миру во всём мире.")
        ])
    ]

    static let character: [NativeIdentityGroup] = [
        .init(id: "thinking", label: "Мышление и самостоятельность", options: [
            .init(id: "curiosity", label: "Любознательность", description: "Стремление разбираться в новом и задавать вопросы."),
            .init(id: "critical-thinking", label: "Критическое мышление", description: "Проверять идеи, факты и выводы перед тем, как на них опираться."),
            .init(id: "systems-thinking", label: "Системность", description: "Видеть связи, причины и последствия в сложных ситуациях."),
            .init(id: "reflection", label: "Рефлексивность", description: "Замечать свои реакции и извлекать опыт из событий."),
            .init(id: "independence", label: "Самостоятельность", description: "Принимать решения, опираясь на собственное суждение."),
            .init(id: "decisiveness", label: "Решительность", description: "Выбирать направление и действовать, когда данных недостаточно."),
            .init(id: "creativity", label: "Креативность", description: "Находить свежие сочетания идей и нестандартные решения.")
        ]),
        .init(id: "action", label: "Действие и результат", options: [
            .init(id: "initiative", label: "Инициативность", description: "Самому замечать возможности и начинать действовать."),
            .init(id: "purposefulness", label: "Целеустремлённость", description: "Сохранять фокус на важной цели, несмотря на препятствия."),
            .init(id: "discipline", label: "Дисциплина", description: "Делать нужное регулярно, а не только по настроению."),
            .init(id: "responsibility", label: "Ответственность", description: "Доводить обязательства до результата и признавать свою роль."),
            .init(id: "organization", label: "Организованность", description: "Выстраивать порядок в задачах, времени и договорённостях."),
            .init(id: "attention-to-detail", label: "Внимательность к деталям", description: "Замечать нюансы, которые влияют на качество результата."),
            .init(id: "courage", label: "Смелость", description: "Действовать, даже когда есть риск ошибки или оценки со стороны.")
        ]),
        .init(id: "resilience", label: "Устойчивость и саморегуляция", options: [
            .init(id: "emotional-resilience", label: "Эмоциональная устойчивость", description: "Сохранять опору и ясность в напряжённых обстоятельствах."),
            .init(id: "flexibility", label: "Гибкость", description: "Перестраивать подход, когда меняется контекст."),
            .init(id: "patience", label: "Терпение", description: "Спокойно выдерживать путь к результату, который требует времени."),
            .init(id: "self-control", label: "Самоконтроль", description: "Управлять импульсами и выбирать осознанную реакцию."),
            .init(id: "optimism", label: "Оптимизм", description: "Сохранять веру в возможность хорошего исхода и искать следующий шаг."),
            .init(id: "confidence", label: "Уверенность", description: "Действовать, доверяя своим знаниям и способности справиться."),
            .init(id: "adaptability", label: "Адаптивность", description: "Быстро осваиваться в новых ролях, условиях и правилах.")
        ]),
        .init(id: "relationships", label: "Отношения и взаимодействие", options: [
            .init(id: "empathy", label: "Эмпатия", description: "Понимать чувства и перспективу другого человека."),
            .init(id: "openness", label: "Открытость", description: "Готовность честно говорить о себе и слышать обратную связь."),
            .init(id: "tact", label: "Тактичность", description: "Учитывать границы и подбирать бережный способ общения."),
            .init(id: "cooperation", label: "Умение сотрудничать", description: "Искать общий результат и строить работу вместе с другими."),
            .init(id: "assertiveness", label: "Ассертивность", description: "Ясно отстаивать свои интересы, уважая интересы других."),
            .init(id: "reliability", label: "Надёжность", description: "Быть человеком, на которого можно положиться."),
            .init(id: "generosity", label: "Щедрость", description: "Делиться временем, знаниями и вниманием без мелочности.")
        ])
    ]
}

