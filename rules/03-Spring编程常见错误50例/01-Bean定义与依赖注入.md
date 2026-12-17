# 分册 03-01：Spring Bean 定义与依赖注入

> 来源：傅健《Spring 编程常见错误 50 例》第 01–03 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、Bean 定义

### 1.1 隐式扫描不到 Bean 的定义

**症状**：`@RestController` / `@Service` / `@Component` / `@Repository` 类已经写好，代码没有任何改动，仅仅调整了包结构（把 Controller 从启动类所在包移到同级的另一个包，例如从 `com.spring.puzzle.class1.example1.application` 移到 `com.spring.puzzle.class1.example1.controller`），接口就 404，或启动后找不到该 Bean（`NoSuchBeanDefinitionException`、找不到 HandlerMapping）。机械可识别的特征：Bean 类所在包不是 `@SpringBootApplication` 启动类所在包及其子包。

**错误写法**：

```java
package com.spring.puzzle.class1.example1.application;

@SpringBootApplication
public class Application {
    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }
}
```

```java
// 位置：com.spring.puzzle.class1.example1.controller
// 与 Application 不同包，也不在其子包下 → 扫不到
package com.spring.puzzle.class1.example1.controller;

@RestController
public class HelloWorldController {
    @RequestMapping(path = "hi", method = RequestMethod.GET)
    public String hi() { return "helloworld"; }
}
```

**正确写法**：

```java
@SpringBootApplication
@ComponentScan("com.spring.puzzle.class1.example1.controller")
public class Application {
    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }
}
```

```java
// 需要扫描多个互不包含的包时，用 @ComponentScans 包多个 @ComponentScan
@ComponentScans(value = { @ComponentScan(value = "com.spring.puzzle.class1.example1.controller") })
```

**规则**：
- MUST 保证每个被注解标记的 Bean（`@Component`/`@Service`/`@Repository`/`@Controller`/`@RestController`/`@Configuration`）所在包，位于 `@SpringBootApplication` 启动类所在包或其子包之内；做不到时 MUST 显式声明 `@ComponentScan`。
- MUST NOT 依赖"把 Bean 挪回启动类同包"来修问题，而应显式声明扫描范围。
- MUST 在显式声明 `@ComponentScan("x.y.z")` 时同步补上原来靠默认值生效的包（如启动类所在包），因为显式指定后默认包不会自动加入。
- SHOULD 在模块化/多包分层工程中，把 `@ComponentScan` 的包名集中写在启动类上，并在新增包时检查是否需要加入。

**原文依据**：第 01 讲·案例 1，`@SpringBootApplication` 继承的 `@ComponentScan` 的 `basePackages` 默认为空（`{}`），此时扫描的是 `declaringClass`（即 `Application.class`）所在的包（调试位置 `ComponentScanAnnotationParser#parse`），所以 Bean 一旦离开该包就扫描不到；显式指定后默认扫描范围不再被添加进去。

**例外/边界**：原文未涉及 `@ComponentScan` 的 `basePackageClasses`、`excludeFilters`（`TypeExcludeFilter`、`AutoConfigurationExcludeFilter`）以及自动配置类扫描的细节。

### 1.2 定义的 Bean 缺少隐式依赖（构造器参数找不到 Bean）

**症状**：启动报 `Parameter 0 of constructor in com.spring.puzzle.class1.example2.ServiceImpl required a bean of type 'java.lang.String' that could not be found.`（`UnsatisfiedDependencyException` / `NoSuchBeanDefinitionException` 家族）。机械可识别的特征：一个 `@Service` 类显式写了带参构造器，而某个构造器参数类型在容器里没有对应 Bean（如 `String`、`Integer` 这类基础类型或未被定义的自定义类型）。

**错误写法**：

```java
@Service
public class ServiceImpl {
    private String serviceName;

    public ServiceImpl(String serviceName) {
        this.serviceName = serviceName;
    }
}
```

**正确写法**：

```java
// 定义一个 Bean 装配给构造器参数 serviceName
@Bean
public String serviceName() {
    return "MyServiceName";
}
```

```java
// 或者：不写显式构造器，改由 Spring 按类型注入真实依赖
@Service
public class ServiceImpl {
    private final OrderRepository orderRepository;

    public ServiceImpl(OrderRepository orderRepository) {
        this.orderRepository = orderRepository;
    }
}
```

**规则**：
- MUST 把"显式定义构造器"视为"Spring 会按构造器参数类型去容器里找 Bean 并反射创建实例"的触发条件，为每个构造器参数准备可注入的 Bean。
- MUST NOT 给 Bean 的构造器声明容器中不存在的基础类型参数（`String`、`int` 等），除非确实定义了对应的 `@Bean`。
- MUST NOT 用一个类定义多个"都能被调用"的构造器；Spring 无从选择时会退回默认无参构造器，而它通常不存在，从而报错。
- MUST NOT 用 `new` 的思维去理解 Spring Bean——Bean 的创建依赖容器装配，不保证能像普通对象那样随意实例化。
- SHOULD 优先让构造器参数是真实的、有对应 Bean 的依赖类型，而不是基础类型。

**原文依据**：第 01 讲·案例 2，创建 Bean 时 `AbstractAutowireCapableBeanFactory#createBeanInstance` 先 `determineConstructorsFromBeanPostProcessors` 取构造器，再 `autowireConstructor` → `ConstructorResolver#createArgumentArray` → `beanFactory.resolveDependency` 从容器中按参数找 Bean，找不到就装配失败；存在两个构造器时 Spring 无从选择，只能尝试调用默认构造器。

**例外/边界**：原文思考题提出"找不到对应 Bean 是否一定报错"留给读者思考，正文未给出结论，故此处不做断言；原文未涉及 `@Autowired(required = false)`、`ObjectProvider`、`@Nullable` 等可选依赖的降级行为。

### 1.3 原型 Bean 被固定（`@Scope` 原型失效）

**症状**：Bean 上标了 `@Scope(ConfigurableBeanFactory.SCOPE_PROTOTYPE)`，但单例 Bean 通过 `@Autowired` 字段持有它之后，多次请求拿到的都是同一个实例（如日志里 `ServiceImpl@4908af` 反复出现），与原型的初衷（每次获取都是新实例）相反。机械可识别的特征：`@Scope(SCOPE_PROTOTYPE)` 的 Bean 被注入到单例 Bean 的字段里。

**错误写法**：

```java
@Service
@Scope(ConfigurableBeanFactory.SCOPE_PROTOTYPE)
public class ServiceImpl {
}
```

```java
@RestController
public class HelloWorldController {
    @Autowired
    private ServiceImpl serviceImpl;   // 只装配一次，之后被固定

    @RequestMapping(path = "hi", method = RequestMethod.GET)
    public String hi() {
        return "helloworld, service is : " + serviceImpl;
    }
}
```

**正确写法（方式一：注入容器，每次现取）**：

```java
@RestController
public class HelloWorldController {
    @Autowired
    private ApplicationContext applicationContext;

    @RequestMapping(path = "hi", method = RequestMethod.GET)
    public String hi() {
        return "helloworld, service is : " + getServiceImpl();
    }

    public ServiceImpl getServiceImpl() {
        return applicationContext.getBean(ServiceImpl.class);
    }
}
```

**正确写法（方式二：`@Lookup` 方法注入）**：

```java
@RestController
public class HelloWorldController {
    @RequestMapping(path = "hi", method = RequestMethod.GET)
    public String hi() {
        return "helloworld, service is : " + getServiceImpl();
    }

    @Lookup
    public ServiceImpl getServiceImpl() {
        return null;   // 方法体不会被执行，返回值由 BeanFactory 提供
    }
}
```

**规则**：
- MUST NOT 把 `@Scope(SCOPE_PROTOTYPE)` 的 Bean 用 `@Autowired` 注入到单例 Bean 的字段上并期望"每次都是新实例"。
- MUST 在需要"每次获取新实例"时改用 `ApplicationContext#getBean(Class)` 现取，或在单例 Bean 上定义 `@Lookup` 方法。
- MUST 在 `@Lookup` 方法中只保留方法签名与返回类型，方法体写什么都行（返回值由容器提供）；MUST NOT 依赖方法体内的日志/逻辑被执行。
- SHOULD 在单例 Bean 中注入原型 Bean 时，一律按"属性值会被固定下来"来审阅代码。

**原文依据**：第 01 讲·案例 3，`AutowiredAnnotationBeanPostProcessor.AutowiredFieldElement#inject` 通过 `beanFactory.resolveDependency` 找到 Bean 后用 `ReflectionUtils.makeAccessible` + `field.set` 设置一次，之后固定不变，不因 `SCOPE_PROTOTYPE` 而改变；`@Lookup` 之所以生效是因为 `hasMethodOverrides()` 为 true，`SimpleInstantiationStrategy#instantiate` 走 CGLIB 子类，调用被 `CglibSubclassingInstantiationStrategy.LookupOverrideMethodInterceptor#intercept` 拦截，最终 `this.owner.getBean(...)`。

**例外/边界**：原文未涉及 `@Scope(proxyMode = ScopedProxyMode.TARGET_CLASS)`、`ObjectFactory`/`ObjectProvider`、`@Lookup` 方法带参数等其它解法。

## 二、依赖注入（上）

### 2.1 同类型多个 Bean，`@Autowired` 无所适从

**症状**：启动或注入时报 `NoUniqueBeanDefinitionException: required a single bean, but 2 were found`（数字可能是大于 1 的任何值），或 Spring Boot 报 `expected single matching bean but found 2: cassandraDataService,oracleDataService`。机械可识别的特征：某个接口被两个及以上 `@Repository`/`@Service`/`@Component` 实现类实现，而注入点按接口类型注入且没有 `@Primary`、`@Priority`、`@Qualifier`，属性名也不与任一 Bean 名精确匹配。

**错误写法**：

```java
public interface DataService {
    void deleteStudent(int id);
}

@Repository
public class OracleDataService implements DataService { /* ... */ }

@Repository
public class CassandraDataService implements DataService { /* ... */ }
```

```java
@RestController
public class StudentController {
    @Autowired
    DataService dataService;   // 2 个候选，无从决策
}
```

**正确写法（按需择一）**：

```java
// 方案 A：属性名与 Bean 名精确匹配，注入点自行决定要哪个
@Autowired
DataService oracleDataService;      // 需要 Oracle
@Autowired
DataService cassandraDataService;   // 需要 Cassandra
```

```java
// 方案 B：@Qualifier 显式指定（详见 2.2 的名称规则）
@Autowired
@Qualifier("cassandraDataService")
DataService dataService;
```

```java
// 方案 C：确有主次之分时，用 @Primary 指定默认候选
@Repository
@Primary
public class OracleDataService implements DataService { /* ... */ }
```

**规则**：
- MUST 在同一个接口/父类型存在多个 Bean 且都需要保留时，于每个注入点用 `@Qualifier` 或"属性名 = Bean 名"精确指定，不要依赖 Spring 的猜测。
- MUST NOT 仅为了消掉 `NoUniqueBeanDefinitionException` 就给某个实现类加 `@Primary`；只有业务上确实存在"默认/主"实现时才加。
- SHOULD 优先用"属性名与 Bean 名精确匹配"这一零配置方式解决同类型多 Bean 的注入歧义。
- MUST 在接受多个 Bean 时，把注入点类型写成可接受多个 Bean 的类型（数组、`Collection`、`Map`），以改变 `indicatesMultipleBeans` 的判定、避免报错。

**原文依据**：第 02 讲·案例 1，`DefaultListableBeanFactory#doResolveDependency` 在 `matchingBeans.size() > 1` 时调用 `determineAutowireCandidate` 决策：先 `@Primary`（`determinePrimaryCandidate`）、再 `@Priority`（`determineHighestPriorityCandidate`）、最后按 Bean 名严格匹配（`matchesBeanName`），都没有则返回 `null`；同时 `@Autowired` 默认 `required = true` 且字段类型不是数组/`Collection`/`Map`（`indicatesMultipleBeans` 为 false）时即抛错。原文强调：与其偷偷随便选一个，不如直接报错。

**例外/边界**：原文提到同类型实现可能不都在自己的项目代码里，而有部分出现在依赖的 Jar 库中；也提到这些错误部分 IDE 能提示、部分不能，且聪明 IDE 也会误报，不能完全依赖 IDE。原文未涉及 `@Priority` 注解的完整用法示例。

### 2.2 `@Qualifier` 引用 Bean 时忽略首字母大小写规则

**症状**：`@Qualifier("CassandraDataService")` 或 `@Qualifier("sQLiteDataService")` 引不到 Bean，报 `UnsatisfiedDependencyException`，嵌套 `NoSuchBeanDefinitionException: No qualifying bean of type 'com.spring.puzzle.class2.example2.DataService' available: expected at least 1 bean which qualifies as autowire candidate. Dependency annotations: {@Autowired(required=true), @Qualifier(value=CassandraDataService)}`。机械可识别的特征：`@Qualifier` 里的名称与"类名首字母处理规则"不符。

**错误写法**：

```java
@Autowired
@Qualifier("CassandraDataService")   // 类名 CassandraDataService，默认 Bean 名是 cassandraDataService
DataService dataService;
```

```java
@Autowired
@Qualifier("sQLiteDataService")      // 类名 SQLiteDataService，默认 Bean 名就是 SQLiteDataService
DataService dataService;
```

**正确写法（二选一）**：

```java
// 方案 A：引用处按默认 Bean 名书写
@Autowired
@Qualifier("cassandraDataService")
DataService dataService;

@Autowired
@Qualifier("SQLiteDataService")
DataService dataService;
```

```java
// 方案 B：定义处显式指定 Bean 名，引用处就不必猜首字母
@Repository("CassandraDataService")
public class CassandraDataService implements DataService { /* ... */ }
```

**规则**：
- MUST 记住默认 Bean 名生成规则：类名转短名后经 `Introspector.decapitalize` 处理——**类名以两个大写字母开头时首字母保持不变，其它情况首字母变小写**（`CassandraDataService` → `cassandraDataService`，`SQLiteDataService` → `SQLiteDataService`）。
- SHOULD 在 `@Qualifier` 引用处与定义处保持同名，并在不确定时改用"定义处显式命名"（如 `@Repository("CassandraDataService")`）来消除大小写歧义。
- MUST NOT 依赖"首字母一律小写"这条简化结论去写 `@Qualifier`。
- MUST 记住：因名称不匹配找不到 Bean 时，抛的是 `NoSuchBeanDefinitionException`（`raiseNoMatchingBeanFound`），而不是同类型多 Bean 的决策失败。

**原文依据**：第 02 讲·案例 2，扫描时 `ClassPathBeanDefinitionScanner#doScan` → `BeanNameGenerator#generateBeanName`，注解 Bean 走 `AnnotationBeanNameGenerator#generateBeanName`：先 `determineBeanNameFromAnnotation` 看有无显式名字，没有则 `buildDefaultBeanName` → `ClassUtils.getShortName` + `Introspector.decapitalize`；`decapitalize` 中"`name.length() > 1` 且第 2 个字符是大写且第 1 个字符也是大写"时原样返回。

**例外/边界**：原文未涉及 `@Qualifier` 用在构造器参数、`@Bean` 方法上的写法，也未涉及 `BeanNameGenerator` 的其它实现（如全限定名生成器）。

### 2.3 引用内部类的 Bean 遗忘外层类名

**症状**：把实现类写成静态内部类后，用 `@Qualifier("innerClassDataService")` 引用报"找不到 Bean"。机械可识别的特征：Bean 类是内部类（如 `StudentController.InnerClassDataService`），引用名只写了内部类短名。

**错误写法**：

```java
public class StudentController {
    @Repository
    public static class InnerClassDataService implements DataService {
        @Override
        public void deleteStudent(int id) { /* 空实现 */ }
    }
}
```

```java
@Autowired
@Qualifier("innerClassDataService")   // 找不到
DataService innerClassDataService;
```

**正确写法**：

```java
@Autowired
@Qualifier("studentController.InnerClassDataService")
DataService innerClassDataService;
```

**规则**：
- MUST 记住内部类 Bean 的默认名称是"外层类短名首字母小写 + `.` + 内部类短名"（`com.spring.puzzle.class2.example3.StudentController.InnerClassDataService` → `studentController.InnerClassDataService`）。
- SHOULD 在定义内部类 Bean 时显式命名（`@Repository("innerClassDataService")`），避免引用处书写这种带点号的名称。
- MUST NOT 把内部类的默认 Bean 名等同于其简单类名。

**原文依据**：第 02 讲·案例 3，`ClassUtils#getShortName` 会把内部类分隔符替换为包分隔符（`INNER_CLASS_SEPARATOR` → `PACKAGE_SEPARATOR`），得到 `StudentController.InnerClassDataService`，再经 `Introspector.decapitalize` 得到 `studentController.InnerClassDataService`。

**例外/边界**：原文思考题问"能否用属性名匹配的方式引用内部类 Bean（如 `DataService studentController.InnerClassDataService;`）"，正文未给出答案，故此处不断言；原文未涉及 CGLIB 类名（`CGLIB_CLASS_SEPARATOR`）在 Bean 名中的实际影响。

## 三、依赖注入（下）

### 3.1 `@Value` 没有注入预期的值

**症状**：配置文件 `application.properties` 里写了 `username=admin`，`@Value("${username}")` 注入后拿到的却是运行程序的计算机用户名；换成 `user.name=admin` 后依旧不对（`systemProperties` 里也有 `user.name`）。机械可识别的特征：`@Value("${...}")` 的 key 与环境变量（`systemEnvironment`）或系统参数（`systemProperties`）中的 key 同名。

**错误写法**：

```properties
# application.properties
username=admin
password=pass
```

```java
@RestController
public class ValueTestController {
    @Value("${username}")
    private String username;      // 实际拿到的是计算机用户名

    @Value("${password}")
    private String password;      // 这个是对的

    @RequestMapping(path = "user", method = RequestMethod.GET)
    public String getUser() {
        return username + ":" + password;
    }
}
```

**正确写法**：

```properties
# 换用带业务前缀、不易与系统属性撞名的 key
app.user.name=admin
app.user.password=pass
```

```java
@Value("${app.user.name}")
private String username;

@Value("${app.user.password}")
private String password;
```

**规则**：
- MUST NOT 用 `username`、`user.name`、`ip`、`password`、`path`、`java.home` 这类极易与环境变量/系统参数同名的裸 key 作为 `@Value("${...}")` 的占位符。
- MUST 给配置项加业务前缀（如 `app.`、`模块名.`），并在命名时同时排查环境变量与系统参数冲突，而不是只排查配置文件本身。
- SHOULD 明确 `@Value` 解析占位符时按"源"的固定顺序逐个查找、命中即返回，因此查找范围不止 `application.properties`。
- MUST NOT 以为 `@Value` 只能装配 `String`：它也能装配自定义对象（如 `@Value("#{student}") private Student student;`）以及其它 Bean 的属性（`@Value("#{student.name}")`）。

**原文依据**：第 03 讲·案例 1，`DefaultListableBeanFactory#doResolveDependency` 先 `getSuggestedValue` 找 `@Value`（`QualifierAnnotationAutowireCandidateResolver#findValue`），再 `resolveEmbeddedValue` 替换占位符，最后由 `converter.convertIfNecessary` 转成目标类型（如字符串转 `UUID` 走 `UUIDEditor#setAsText`）；占位符替换由 `PropertySourcesPlaceholderConfigurer` 按 `PropertySources` 进行，`PropertySourcesPropertyResolver#getProperty` 遍历源、查到即 `return`；源列表包含 `systemProperties`、`systemEnvironment`、`random`、`applicationConfig: classpath:/application.properties]` 等，且顺序在启动时已固定。

**例外/边界**：原文指出换成 `user.name` 仍会失败，因为 `systemProperties` 中恰有 `user.name`；原文未涉及 `@Value` 默认值写法 `${key:default}`、`@ConfigurationProperties` 替代方案、`@Value` 注入静态字段或构造器参数等问题。

### 3.2 错乱的注入集合（收集装配与直接装配混用）

**症状**：定义了 `student1()`、`student2()` 等多个 `Student` 类型 `@Bean`，同时又有 `@Bean public List<Student> students()`；注入到 `StudentController(List<Student> students)` 后，只看到 `student1`/`student2`，后来以 `List` 直接定义的 `student3`/`student4` 完全不生效。机械可识别的特征：同一元素类型同时存在"多个单元素 `@Bean`"与"一个 `List<T>`/数组/`Map` 的 `@Bean`"，且注入点声明为集合类型。

**错误写法**：

```java
@Bean
public Student student1() { return createStudent(1, "xie"); }

@Bean
public Student student2() { return createStudent(2, "fang"); }
```

```java
@Bean
public List<Student> students() {           // 不生效，收集装配优先
    Student student3 = createStudent(3, "liu");
    Student student4 = createStudent(4, "fu");
    return Arrays.asList(student3, student4);
}
```

**正确写法（二选一，绝不混用）**：

```java
// 方案 A：只用"直接装配"——一个 List Bean 装全部
@Bean
public List<Student> students() {
    return Arrays.asList(createStudent(1, "xie"), createStudent(2, "fang"),
                         createStudent(3, "liu"), createStudent(4, "fu"));
}
```

```java
// 方案 B：只用"收集装配"——每个学生一个 Bean
@Bean public Student student1() { return createStudent(1, "xie"); }
@Bean public Student student2() { return createStudent(2, "fang"); }
@Bean public Student student3() { return createStudent(3, "liu"); }
@Bean public Student student4() { return createStudent(4, "fu"); }
```

**规则**：
- MUST 在同一个集合注入目标上只使用一种装配风格：要么"多个单元素 Bean 被收集"，要么"一个集合 Bean 被直接注入"。
- MUST NOT 让同一元素类型的单元素 `@Bean` 与 `List<T>`（或数组、`Map`）`@Bean` 同时存在并期望合并或以后者为准。
- MUST 记住判定顺序：`doResolveDependency` 先调 `resolveMultipleBeans`，非 `null` 即直接返回；只有收集装配一个 Bean 都没找到时，才回退到 `findAutowireCandidates` 的直接装配。
- SHOULD 在审阅集合注入代码时，先确认该元素类型在容器中是否已有多个单元素 Bean。

**原文依据**：第 03 讲·案例 2，收集装配由 `DefaultListableBeanFactory#resolveMultipleBeans` 完成：取元素类型 `descriptor.getResolvableType().asCollection().resolveGeneric()`，按元素类型 `findAutowireCandidates(..., new MultiElementDescriptor(descriptor))` 找出全部 Bean，再用 `converter.convertIfNecessary(matchingBeans.values(), type)`（实际是 `CollectionToCollectionConverter`）转成目标集合类型；`doResolveDependency` 中 `Object multipleBeans = resolveMultipleBeans(...)` 非空即 `return`，因此两种方式不能同存。

**例外/边界**：原文提到 `StreamDependencyDescriptor`（装配 stream）、数组（`type.isArray()`）、`Map`（`Map.class == type`）也走 `resolveMultipleBeans`，但未给出这些形态的完整示例；原文思考题"如何让学生 2 优先输出"未给出结论，故此处不断言集合顺序规则。

## 自查清单

- [ ] 每个 `@Component`/`@Service`/`@Repository`/`@Controller`/`@RestController`/`@Configuration` 类所在包，都在 `@SpringBootApplication` 启动类所在包或其子包内；否则启动类上已显式声明 `@ComponentScan`，且原默认包也被补上（或改用 `@ComponentScans`）。
- [ ] 没有任何 Bean 的构造器参数是容器里不存在的类型（尤其 `String`、基础类型）；需要时已定义对应 `@Bean`。
- [ ] 没有任何类同时定义了多个"都可调用"的构造器，也没有依赖不存在的默认无参构造器。
- [ ] 不存在"单例 Bean 用 `@Autowired` 字段持有 `@Scope(SCOPE_PROTOTYPE)` Bean 却期望每次新实例"的写法；需要新实例处已改用 `ApplicationContext#getBean` 或 `@Lookup`。
- [ ] 每个 `@Lookup` 方法只保留签名与返回类型，方法体内没有必须执行的业务逻辑。
- [ ] 同一接口/父类型存在多个 Bean 时，每个注入点都有 `@Qualifier` 或"属性名 = Bean 名"的精确指定；`@Primary` 只在业务上确实有主实现时才使用。
- [ ] 所有 `@Qualifier` 名称符合默认 Bean 名规则（两个大写字母开头则首字母不变，否则首字母小写），或定义处已显式命名。
- [ ] 引用内部类 Bean 时用的是 `外层类短名首字母小写 + "." + 内部类短名`（如 `studentController.InnerClassDataService`），或定义处已显式命名。
- [ ] 所有 `@Value("${...}")` 的 key 都带业务前缀，且逐一确认过不与 `systemEnvironment`、`systemProperties` 中的同名项冲突。
- [ ] 同一个集合注入目标上，没有混用"多个单元素 Bean 收集"与"一个集合 Bean 直接装配"两种风格。
- [ ] 未把 IDE 的提示当作唯一防线：上述错误都能通过编译，必须靠代码审阅与自检清单兜住。

> 边界说明：第 01–03 讲未涉及 `@Configuration`/`proxyBeanMethods`、静态工厂方法与实例工厂方法、`@ConditionalOnMissingBean`、构造器注入省略 `@Autowired`、`@Resource` 与 `@Autowired` 的差异、泛型 Bean 注入、`ObjectProvider`、循环依赖与 `@Lazy` 等主题；遇到这些代码时不得援引本册结论，需另找依据。
