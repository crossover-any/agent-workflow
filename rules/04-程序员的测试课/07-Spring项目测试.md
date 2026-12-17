# 分册 04-07：Spring 项目中的单元测试与集成测试

> 来源：郑晔《程序员的测试课》第 13、14 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、Spring 项目中的单元测试

### 1.1 单元测试构建业务核心，Spring 基础设施用于集成测试

**要点**：Spring 提供了一条测试之路，让我们在最终打包之前，能够让自己编写的代码在本地得到完整验证。简单来说就是：**使用单元测试构建稳定的业务核心，使用 Spring 提供的基础设施进行集成测试**。严格地说，构建稳定的业务核心并不依赖于 Spring；Spring 提供的是一个将组件组装到一起的基础设施，也就是依赖注入（Dependency Injection，简称 DI）容器。

**反例/正例**：原文无代码示例。反例＝把业务核心的测试也写成依赖 Spring 容器启动的测试；正例＝业务核心用普通单元测试，只有需要 Spring 基础设施时才走集成测试。

**规则**：
- MUST 用单元测试构建稳定的业务核心，把 Spring 基础设施留给集成测试。
- SHOULD 在业务核心测试中不启动 DI 容器，像测试普通对象一样测试业务类。

**原文依据**：第 13 讲"Spring 的测试"一节给出的两条测试路线。

**例外/边界**：原文指出业务核心的稳定构建其实并不依赖 Spring。

### 1.2 DI 容器容易被误用，反而阻碍测试

**要点**：通常我们会利用 DI 容器完成工作，也正是因为 DI 容器用起来很容易，所以常常会造成 **DI 容器的误用，反而会阻碍测试**。依赖注入的风格会引导我们编写能够组合的代码，也就是不要在类的内部创建组件，而是通过依赖注入的方式将组件注入到对象之中。所以，在一个使用 Spring 的项目中进行单元测试的关键就是：**保证代码是可组合的，也就是通过依赖注入的**。有人会说"我们都用了 Spring，那代码肯定是组合的"，这还真不一定，有些错误的做法就会造成对依赖注入的破坏，进而造成单元测试的困难。

**反例/正例**：反例＝在类的内部自行创建组件，或让业务类知晓 DI 容器；正例＝依赖由外部注入，类本身不关心依赖怎么产生。

**规则**：
- MUST 通过依赖注入把组件注入对象，MUST NOT 在类的内部创建组件。
- MUST NOT 以"项目用了 Spring"为由认定代码已可组合，必须逐个类检查依赖是否来自注入。

**原文依据**：第 13 讲关于 DI 容器误用阻碍测试、以及"保证代码可以组合"的论断。

**例外/边界**：原文未涉及。

### 1.3 不使用基于字段的注入

**要点**：一种典型的错误是**基于字段的注入**：

```java
@Service
public class TodoItemService {
  @Autowired
  private TodoItemRepository repository;

}
```

`@Autowired` 是一个很好用的特性，它会告诉 Spring 自动帮我们注入相应的组件。在字段上加 `@Autowired` 是一段容易写的代码，但它对单元测试却很不友好，因为你需要很繁琐地去设置这个字段的值，比如通过反射。正确的做法很简单：提供一个构造函数，把 `@Autowired` 放在构造函数上。

```java
@Service
public class TodoItemService {
  private final TodoItemRepository repository;

  @Autowired
  public TodoItemService(final TodoItemRepository repository) {
    this.repository = repository;
  }
  ...
}
```

这样一来，编写测试的时候我们只要像普通对象一样去测试就好了。

**反例/正例**：反例＝`@Autowired private TodoItemRepository repository;` 字段注入；正例＝`private final` 字段 + 构造函数注入。

**规则**：
- MUST NOT 使用基于字段的注入（在字段上标注 `@Autowired`）。
- MUST 使用构造函数注入，把依赖声明为 `private final` 并在构造函数中赋值。
- MUST NOT 为了给字段注入的依赖赋值而在测试中写反射。

**原文依据**：第 13 讲"不使用基于字段的注入"一节的错误示例与构造函数修正示例。

**例外/边界**：原文未涉及。

### 1.4 用 Lombok 的 `@RequiredArgsConstructor` 简化构造函数注入

**要点**：这种构造函数一般都可以利用 IDE 的快捷键生成，所以这段代码对我们来说也不是很重的负担。如果还嫌弃这种代码的冗余，也可以用 Lombok（Lombok 是一个帮助我们生成代码的程序库）的 Annotation 来简化代码：

```java
@Service
@RequiredArgsConstructor
public class TodoItemService {
  private final TodoItemRepository repository;

  ...
}
```

**反例/正例**：正例＝`@Service` + `@RequiredArgsConstructor` + `private final` 依赖，既保持构造函数注入，又不写样板代码。

**规则**：
- SHOULD 用 Lombok 的 `@RequiredArgsConstructor` 配合 `private final` 字段来消除构造函数样板代码。
- MUST 保持注入方式仍为构造函数注入，不得借简化之名退回字段注入。

**原文依据**：第 13 讲关于用 Lombok Annotation 简化构造函数注入的示例。

**例外/边界**：原文把 Lombok 定位为"帮助我们生成代码的程序库"，使用与否取决于是否"嫌弃这种代码的冗余"。

### 1.5 不依赖于 ApplicationContext

**要点**：使用 Spring 的另一种典型错误，是通过 `ApplicationContext` 获取依赖的对象：

```java
@Service
public class TodoItemService {
  @Autowired
  private ApplicationContext context;
  
  private TodoItemRepository repository; 
  
  public TodoItemService() {
    this.repository = context.getBean(TodoItemRepository.class);
  }
  ...
}
```

我们可以把 `ApplicationContext` 理解成 DI 容器，原本使用 DI 容器的优点就是可以不知晓依赖是怎么产生的，而在这段代码里却知晓了 DI 容器，这就完全打破了 DI 容器设计的初衷。**在业务核心代码中出现 `ApplicationContext` 是一种完全错误的做法。** 一方面它打破了 DI 容器原本的设计，另一方面还让业务核心代码对第三方代码（也就是 `ApplicationContext`）产生了依赖。从设计的角度看，`ApplicationContext` 的出现使得测试这段代码时必须引入 `ApplicationContext`，还要在测试中向它添加相应的组件，这会让一个原本很简单的测试变得复杂起来。Spring 最大的优点是可以在代码层面上不依赖于 Spring，而错误的做法反而是深深地依赖于 Spring。

**反例/正例**：反例＝业务类里持有 `ApplicationContext` 并 `context.getBean(...)`；正例＝业务类只声明自己真正需要的依赖，由容器在构造时注入。

**规则**：
- MUST NOT 在业务核心代码中出现 `ApplicationContext`。
- MUST NOT 通过 `context.getBean(...)` 获取依赖对象。
- MUST 让业务核心代码不依赖 Spring 的类型，保持代码层面不依赖框架。

**原文依据**：第 13 讲"不依赖于 ApplicationContext"一节，以及"业务代码不要过度依赖于框架"的结论。

**例外/边界**：原文明确说业务核心代码中出现 `ApplicationContext` 是"完全错误的做法"，未给出允许的例外场景。

### 1.6 `@MockBean` 与 Mock 框架的选择

**要点**：Spring 其实还真提供了一个对单元测试的支持，也就是 `@MockBean`，帮我们进行 Mock 对象的初始化：

```java
@MockBean
private TodoItemRepository repository;
```

它就等同于：

```java
@BeforeEach
public void setUp() {
  this.repository = mock(TodoItemRepository.class);
  ...
}
```

但原文并不想特意强调这种做法：一方面这种初始化的代码清晰且不复杂；另一方面，即便真的打算节省这两行代码，更好的做法是根据所使用的 Mock 框架采用其对应的做法。比如使用 Mockito，可以这么写：

```java
@ExtendWith(MockitoExtension.class)
public class TodoItemServiceTest {
  @Mock
  private TodoItemRepository repository;
}
```

不过 `@MockBean` 并非一无是处，我们在集成测试中会用到它，让它参与到依赖注入的过程中去。

**反例/正例**：反例＝在纯单元测试里为了省两行初始化代码而使用 `@MockBean`（从而拉起 Spring 上下文）；正例＝纯单元测试用 Mockito 的 `@ExtendWith(MockitoExtension.class)` + `@Mock`，`@MockBean` 留给集成测试。

**规则**：
- MUST 在纯单元测试中使用所选 Mock 框架自身的方式（Mockito 用 `@ExtendWith(MockitoExtension.class)` + `@Mock`）。
- SHOULD 避免仅为初始化 Mock 对象而在单元测试中使用 `@MockBean`。
- MUST 把 `@MockBean` 用在需要参与依赖注入过程的集成测试中。

**原文依据**：第 13 讲结尾对 `@MockBean` 与 Mockito 写法的对比，以及"`@MockBean` 在集成测试中会用到"的预告。

**例外/边界**：原文承认 `@MockBean` 并非一无是处，其价值场景是集成测试。

## 二、Spring 项目中的集成测试

### 2.1 测试前后数据库必须一致，且不得为测试修改代码

**要点**：一个好的测试要有可重复性，这句话放到数据库上就是要**保证测试之前的数据库和测试之后的数据库是一样的**。做测试的一个关键点是**不能为了测试的需要而修改代码**；如果真的要修改，也许应该修改的是设计，而不仅仅是代码。虽然不能修改代码，但我们可以提供不同的配置：只要给应用提供不同的数据库连接信息，它就会连到不同的数据库上。Spring 给了我们一个提供不同配置的机会，只要在测试中声明一个不同的属性配置即可：

```java
@ExtendWith(SpringExtension.class)
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@TestPropertySource("classpath:test.properties")
public class TodoItemRepositoryTest {
  ...
}
```

这里用 classpath 上的 `test.properties` 中的配置，去替换掉缺省的配置（也就是真实的数据库）。

**反例/正例**：反例＝为了让测试跑通去改业务代码，或让测试直接写真实库并留下脏数据；正例＝用 `@TestPropertySource("classpath:test.properties")` 提供测试配置，代码保持不变。

**规则**：
- MUST 保证测试前后数据库状态一致（可重复）。
- MUST NOT 为了测试的需要而修改代码；需要改动时应先考虑改设计。
- MUST 通过测试配置（如 `@TestPropertySource` + `test.properties`）提供不同的数据库连接信息，而不是改代码。
- SHOULD 在 `@DataJpaTest` 上使用 `@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)` 表示使用自己配置的数据库，而非自动替换。

**原文依据**：第 14 讲"测试配置"一节关于可重复性、不改代码与配置替换的论述及示例。

**例外/边界**：原文只允许"提供不同的配置"，不允许修改代码。

### 2.2 嵌入式内存数据库及其 SQL 不一致问题

**要点**：保证数据库可重复性有两种做法：**嵌入式内存数据库**和**事务回滚**。要用嵌入式内存数据库，需要提供相应的配置。Java 世界中常见的嵌入式内存数据库有 H2、HSQLDB、Apache 的 Derby 等，配置一个测试依赖即可，以 H2 为例：

```java
testImplementation "com.h2database:h2:$h2Version"
```

再提供相应配置：

```java
jdbc.driverClassName=org.h2.Driver
jdbc.url=jdbc:h2:mem:todo;DB_CLOSE_DELAY=-1
hibernate.dialect=org.hibernate.dialect.H2Dialect
hibernate.hbm2ddl.auto=create
```

"如果运气好的话，你的测试就可以顺利地运行了。是的，运气好的话。"之所以把严肃的事归结到运气，是因为**SQL 的不一致**：虽然 SQL 有一个统一的标准，然而几乎每个数据库引擎为了某些特点都有一些特殊的处理，真实情况是总有一部分 SQL 只能运行在特定的引擎上。用 JPA 时，因为 JPA 会根据数据库引擎替我们生成真实的 SQL，问题体现得还不是特别明显；但如果用的是 MyBatis 或其它需要手写 SQL 的技术，一旦发现不能运行的 SQL，就不得不在两个有差异的数据库之间权衡。所以嵌入式内存数据库看上去很美，但实际项目中用得并不多。

**反例/正例**：反例＝以为换上 H2 配置就能跑通所有测试，忽略手写 SQL 的方言差异；正例＝评估项目是否大量手写 SQL，再决定是否采用内存数据库。

**规则**：
- MUST 在采用嵌入式内存数据库时同时提供测试依赖与对应配置（如 H2 的驱动、URL、`hibernate.dialect`、`hibernate.hbm2ddl.auto`）。
- MUST NOT 假定同一段 SQL 在内存数据库与真实数据库上都能运行。
- SHOULD 在项目大量手写 SQL（如 MyBatis）时优先考虑事务回滚方案。

**原文依据**：第 14 讲"嵌入式内存数据库"一节对 H2 依赖与配置的示例，以及对 SQL 不一致问题的分析。

**例外/边界**：原文明确表示该技术"看上去很美"，但作者在实际项目中用得并不多。

### 2.3 事务回滚：配置与开发环境一致，靠 `@DataJpaTest` 默认回滚

**要点**：在事务回滚的方式中，配置几乎与标准的应用配置一样：

```java
spring.datasource.url=jdbc:mysql://localhost:3306/todo_test?useUnicode=true&characterEncoding=utf-8&useSSL=false&allowPublicKeyRetrieval=true
spring.datasource.username=todo
spring.datasource.password=geektime
spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver
```

通常为了不让测试过程和开发过程造成数据冲突，我们会创建两个不同的数据库：

```java
create database todo_dev;
create database todo_test;
```

一个用来做手工测试，另一个交由自动化测试使用，从数据库后缀名就可以看出二者的差异。采用这种做法，代码面对的是同样的数据库引擎，也就不必担心 SQL 不兼容的问题。事务回滚体现在 `@DataJpaTest` 上，它把数据库回滚做成了缺省的配置，所以我们什么都不用做，就可以获得这样的能力。

**反例/正例**：反例＝测试与手工测试共用同一个库，互相污染数据；正例＝`todo_dev` 与 `todo_test` 分离，测试用 `@DataJpaTest` 的默认回滚。

**规则**：
- SHOULD 采用事务回滚作为数据库测试的默认方案，让测试与真实环境使用同一数据库引擎。
- MUST 为自动化测试与手工测试分别建立数据库（如 `todo_dev` 与 `todo_test`）。
- MUST 在需要回滚能力时使用 `@DataJpaTest`（其默认配置即包含数据库回滚），不要自行取消回滚。

**原文依据**：第 14 讲"事务回滚"一节的数据源配置、双库建库语句与 `@DataJpaTest` 默认回滚的说明。

**例外/边界**：原文提到可以取消数据的回滚，但明确说"这并不是值得推荐的做法"。

### 2.4 测试数据准备：`TestEntityManager` 与 `@JdbcTest` + `@Sql`

**要点**：与大多数测试一样，测试与数据库的集成也要做一些准备，需要准备的往往是数据，提前插入到数据库里。可以使用 Spring 提供的基础设施（`TestEntityManager`）向数据库中完成这个工作：

```java
@ExtendWith(SpringExtension.class)
@DataJpaTest
public class ExampleRepositoryTests {
  @Autowired
  private TestEntityManager entityManager;

  @Test
  public void should_work() throws Exception {
    this.entityManager.persist(new User("sboot", "1234"));
    ...
  }
}
```

如果用的不是 JPA 而是其它的数据访问方式，Spring 也提供了 `@JdbcTest`，这相当于一个更基础的配置，因为只要有 `DataSource`，它就可以很好地工作起来，适用于绝大多数的测试情况；相应地，数据工作也更加直接，采用 SQL 就可以：

```java
@JdbcTest
@Sql({"test-data.sql"})
class EmployeeDAOIntegrationTest {
  @Autowired
  private DataSource dataSource;
  
  ...
}
```

**反例/正例**：反例＝在测试方法里直接拼业务代码造数据、绕过测试基础设施；正例＝JPA 场景用 `@Autowired TestEntityManager` 的 `persist`，非 JPA 场景用 `@JdbcTest` + `@Sql({"test-data.sql"})`。

**规则**：
- MUST 在测试中显式准备所需数据，再执行被测行为。
- SHOULD 在 JPA 场景使用 `@Autowired` 注入的 `TestEntityManager` 调用 `persist` 准备数据。
- SHOULD 在非 JPA 场景使用 `@JdbcTest` 配合 `@Sql` 加载 SQL 数据脚本，并注入 `DataSource`。

**原文依据**：第 14 讲事务回滚小节中的数据准备示例与 `@JdbcTest`/`@Sql` 示例。

**例外/边界**：原文指出 `@JdbcTest` 只要有 `DataSource` 就能工作，适用于绝大多数测试情况。

### 2.5 整体集成：`@SpringBootTest` + `@AutoConfigureMockMvc` + `@Transactional`

**要点**：到了编写 Web 接口这步，基本上完成了几乎所有的工作，只差给外界一个接口让它和我们的系统连接起来。采用整体集成的方式对系统进行测试，关键点就是 `@SpringBootTest`，它把所有的组件都连接了起来：

```java
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
public class TodoItemResourceTest {
  ...
}
```

集成测试分为两种，一种把所有代码都集成起来的测试，另一种是针对外部组件的集成。从代码上来看，后一种测试只是针对一个单元在测试，所以它兼具单元测试和集成测试的特点。

**反例/正例**：正例＝用 `@SpringBootTest` + `@AutoConfigureMockMvc` + `@Transactional` 做端到端接口验证。

**规则**：
- MUST 在需要把所有组件连接起来做整体集成测试时使用 `@SpringBootTest`。
- MUST 在 Web 接口整体集成测试上配合 `@AutoConfigureMockMvc` 与 `@Transactional`。
- SHOULD 把"针对外部组件的集成测试"与"集成所有代码的测试"区分对待。

**原文依据**：第 14 讲"Web 接口测试"一节的整体集成示例与集成测试两分法的说明。

**例外/边界**：原文未涉及。

### 2.6 单元级集成：`@WebMvcTest` + `@MockBean` 模拟服务层

**要点**：测试 Web 接口也有一种类似于单元测试的集成方式，它采用 `@WebMvcTest`：

```java
@WebMvcTest(TodoItemResource.class)
public class TodoItemResourceTest {
  ...
}
```

这里指定了要测试的组件 `TodoItemResource`。在这个测试里，它不会集成所有的组件，只会集成与 `TodoItemResource` 相关的部分，但整个 Web 处理过程是完整的。如果把它视为单元测试，服务层后面的代码都是外部的，可以采用模拟对象把它控制在可控范围内，这个时候上一讲提到的 `@MockBean` 就开始发挥作用了：

```java
@WebMvcTest(TodoItemResource.class)
public class TodoItemResourceTest {
  @MockBean
  private TodoItemService service;
  
  @Test
  public void should_add_item() throws Exception {
    when(service.addTodoItem(TodoParameter.of("foo"))).thenReturn(new TodoItem("foo"));
    ...
  }
}
```

在这里，`@MockBean` 标记的 `TodoItemService` 模拟对象会参与到组件组装的过程中，成为 `TodoItemResource` 的组成部分，我们就可以设置它的行为。如果 Web 接口同服务层有比较复杂的交互，那这种做法就能够很好地处理，当然并不建议这里做得过于复杂。`@WebMvcTest` 这种偏向于单元测试的做法，执行速度相对于 `@SpringBootTest` 这种集成了所有组件的做法而言要快一些；所以如果测试的量大起来，采用 `@WebMvcTest` 会有一定的优势。

**反例/正例**：反例＝用 `@SpringBootTest` 覆盖所有 Controller 用例，导致测试量大时速度慢；正例＝用 `@WebMvcTest(TodoItemResource.class)` + `@MockBean` 模拟服务层，只验证 Web 层。

**规则**：
- MUST 用 `@WebMvcTest(被测组件.class)` 明确指定要测试的组件，只集成与该组件相关的部分。
- MUST 在 `@WebMvcTest` 中用 `@MockBean` 标记服务层依赖，让它参与组件组装，并用 `when(...).thenReturn(...)` 设置行为。
- SHOULD 在测试量较大时优先用 `@WebMvcTest` 以换取更快的执行速度。
- SHOULD 避免把 Web 接口与服务层之间的模拟交互做得过于复杂。

**原文依据**：第 14 讲 `@WebMvcTest` 与 `@MockBean` 示例，以及关于执行速度与复杂度的评论。

**例外/边界**：原文明确说"我不建议这里做得过于复杂"。

### 2.7 `MockMvc`：模拟 Web 环境，不启动真实 Web 服务器

**要点**：怎么更好地不依赖于 Web 服务器进行测试，是摆在 Spring 面前的问题。答案是 **Spring 提供了模拟的 Web 环境**。具体到测试上，它就是 `MockMvc` 对象发挥的作用：

```java
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
public class TodoItemResourceTest {
    @Autowired
    private MockMvc mockMvc;
    ...

    @Test
    public void should_add_item() throws Exception {
        String todoItem = "{ " +
                "\"content\": \"foo\"" +
                "}";
        mockMvc.perform(MockMvcRequestBuilders.post("/todo-items")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(todoItem))
                .andExpect(status().isCreated());
        assertThat(repository.findAll()).anyMatch(item -> item.getContent().equals("foo"));
    }
}
```

这里的关键是 `@AutoConfigureMockMvc`，它为我们配置好了 `MockMvc`，剩下的就是使用这个配置好的环境进行访问。从程序库的角度看，`MockMvc` 可以理解成客户端的 Moco，同样是设置请求和应答；和 Moco 不同的点在于，它的请求是设置好的，而应答要匹配。从实现的角度理解，它就是那个模拟的 Web 环境：所谓模拟的环境，是因为它根本没有启动真正的 Web 服务器，而是直接去调用了我们的代码，省略了请求在网络上走一遭的过程；但请求进到服务器之后的主要处理都在（无论是各种 Filter 的处理，还是从请求体到请求对象的转换）。`MockMvc` 是 Spring 轻量级开发的一个重要组成部分。

**反例/正例**：反例＝为了测接口而启动真实 Web 服务器、走网络；正例＝`@AutoConfigureMockMvc` + `@Autowired MockMvc`，用 `mockMvc.perform(...)` 构造请求并 `andExpect(status().isCreated())` 断言应答。

**规则**：
- MUST 用 `@AutoConfigureMockMvc` 配置 `MockMvc`，并通过 `@Autowired` 注入后使用。
- MUST 用 `mockMvc.perform(MockMvcRequestBuilders.post(...).contentType(MediaType.APPLICATION_JSON).content(...))` 构造请求，用 `andExpect(status().isCreated())` 之类的匹配器断言应答。
- SHOULD 采用模拟 Web 环境（不启动真实 Web 服务器）进行接口测试，以摆脱对部署过程的依赖并提升测试速度。
- SHOULD 避免使用真实的 Web 环境（走网络的那种）做接口测试。

**原文依据**：第 14 讲 `MockMvc` 用法示例、对模拟 Web 环境原理的解释，以及结尾"不提取消回滚与真实 Web 环境，因为它们并不是值得推荐的做法"。

**例外/边界**：原文承认可以取消数据回滚、也可以使用真实的 Web 环境（走网络的那种），但明确说明"不提是因为它们并不是值得推荐的做法"。

## 自查清单

- [ ] 业务核心用单元测试、Spring 基础设施用于集成测试，两者没有混用。
- [ ] 没有基于字段的注入；依赖通过构造函数注入，字段为 `private final`。
- [ ] 业务核心代码中没有出现 `ApplicationContext`，也没有 `context.getBean(...)`。
- [ ] 纯单元测试用 Mock 框架自身的方式（Mockito 的 `@ExtendWith(MockitoExtension.class)` + `@Mock`），而不是 `@MockBean`。
- [ ] 没有为了测试通过而修改业务代码；差异只体现在配置（`@TestPropertySource` / `test.properties`）上。
- [ ] 数据库测试保证测试前后数据一致：要么嵌入式内存数据库（H2 等，配好依赖与配置），要么事务回滚。
- [ ] 采用事务回滚方案时，自动化测试库与手工测试库分开（如 `todo_test` / `todo_dev`）。
- [ ] 需要回滚时依赖 `@DataJpaTest` 的默认回滚，没有取消回滚。
- [ ] 测试数据显式准备：JPA 用 `TestEntityManager.persist`，非 JPA 用 `@JdbcTest` + `@Sql`。
- [ ] 整体集成测试使用 `@SpringBootTest` + `@AutoConfigureMockMvc` + `@Transactional`。
- [ ] 只测某个组件时使用 `@WebMvcTest(被测组件.class)`，并用 `@MockBean` 模拟服务层依赖。
- [ ] 接口测试通过 `MockMvc` 在模拟 Web 环境中进行，未启动真实 Web 服务器、未走网络。
- [ ] 手写 SQL 较多的项目没有盲目使用嵌入式内存数据库，SQL 兼容性风险已被评估。
